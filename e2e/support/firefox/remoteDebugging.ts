import { connect, type Socket } from 'node:net';

export interface Packet {
  from?: string;
  error?: string;
  message?: string;
  [field: string]: unknown;
}

const SEPARATOR = ':'.charCodeAt(0);
const CONNECT_TIMEOUT_MS = 15_000;
const REPLY_TIMEOUT_MS = 30_000;
const RETRY_MS = 100;

export function encodePacket(packet: Packet): Buffer {
  const body = Buffer.from(JSON.stringify(packet), 'utf-8');
  return Buffer.concat([Buffer.from(`${body.length}:`, 'utf-8'), body]);
}

export class PacketReader {
  private buffered = Buffer.alloc(0);

  push(chunk: Buffer): Packet[] {
    this.buffered = Buffer.concat([this.buffered, chunk]);
    const packets: Packet[] = [];
    for (;;) {
      const separator = this.buffered.indexOf(SEPARATOR);
      if (separator === -1) return packets;
      const prefix = this.buffered.subarray(0, separator).toString('utf-8');
      if (!/^\d+$/.test(prefix)) throw new Error(`Not a remote debugging packet: it starts with "${prefix.slice(0, 20)}".`);
      const end = separator + 1 + Number(prefix);
      if (this.buffered.length < end) return packets;
      packets.push(JSON.parse(this.buffered.subarray(separator + 1, end).toString('utf-8')) as Packet);
      this.buffered = this.buffered.subarray(end);
    }
  }
}

interface Waiter {
  actor: string;
  resolve(packet: Packet): void;
  reject(error: Error): void;
}

export interface RemoteDebugger {
  request(packet: Packet & { to: string; type: string }): Promise<Packet>;
  close(): void;
}

function openSocket(port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1');
    socket.once('connect', () => resolve(socket));
    socket.once('error', reject);
  });
}

async function openSocketWhenListening(port: number): Promise<Socket> {
  const deadline = Date.now() + CONNECT_TIMEOUT_MS;
  for (;;) {
    try {
      return await openSocket(port);
    } catch (error) {
      if (Date.now() > deadline) throw new Error(`Firefox did not open its remote debugging port ${port}: ${(error as Error).message}`);
      await new Promise((done) => setTimeout(done, RETRY_MS));
    }
  }
}

export async function connectRemoteDebugger(port: number): Promise<RemoteDebugger> {
  const socket = await openSocketWhenListening(port);
  const reader = new PacketReader();
  const waiters: Waiter[] = [];
  const unclaimed: Packet[] = [];

  const fail = (error: Error) => {
    for (const waiter of waiters.splice(0)) waiter.reject(error);
  };
  const deliver = (packet: Packet) => {
    const at = waiters.findIndex((waiter) => waiter.actor === packet.from);
    if (at === -1) unclaimed.push(packet);
    else waiters.splice(at, 1)[0]!.resolve(packet);
  };
  socket.on('data', (chunk) => {
    try {
      reader.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf-8') : chunk).forEach(deliver);
    } catch (error) {
      fail(error as Error);
      socket.destroy();
    }
  });
  socket.on('error', fail);
  socket.on('close', () => fail(new Error('Firefox closed the remote debugging connection.')));

  const next = (actor: string) =>
    new Promise<Packet>((resolve, reject) => {
      const at = unclaimed.findIndex((packet) => packet.from === actor);
      if (at !== -1) {
        resolve(unclaimed.splice(at, 1)[0]!);
        return;
      }
      const waiter: Waiter = { actor, resolve, reject };
      const timer = setTimeout(() => {
        waiters.splice(waiters.indexOf(waiter), 1);
        reject(new Error(`Firefox did not answer ${actor} within ${REPLY_TIMEOUT_MS / 1000} seconds.`));
      }, REPLY_TIMEOUT_MS);
      waiter.resolve = (packet) => {
        clearTimeout(timer);
        resolve(packet);
      };
      waiter.reject = (error) => {
        clearTimeout(timer);
        reject(error);
      };
      waiters.push(waiter);
    });

  await next('root');

  return {
    async request(packet) {
      const reply = next(packet.to);
      socket.write(encodePacket(packet));
      const answer = await reply;
      if (answer.error) throw new Error(`Firefox refused ${packet.type}: ${answer.message ?? answer.error}`);
      return answer;
    },
    close: () => socket.destroy(),
  };
}

export async function installTemporaryAddon(port: number, addonPath: string): Promise<string> {
  const remote = await connectRemoteDebugger(port);
  try {
    const root = await remote.request({ to: 'root', type: 'getRoot' });
    if (typeof root.addonsActor !== 'string') throw new Error('Firefox offers no add-ons actor over remote debugging.');
    const installed = await remote.request({ to: root.addonsActor, type: 'installTemporaryAddon', addonPath });
    const addon = installed.addon as { id?: string } | undefined;
    if (!addon?.id) throw new Error(`Firefox did not install ${addonPath}: ${JSON.stringify(installed)}`);
    return addon.id;
  } finally {
    remote.close();
  }
}

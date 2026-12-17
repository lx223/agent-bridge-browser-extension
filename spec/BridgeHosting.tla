--------------------------- MODULE BridgeHosting ---------------------------
EXTENDS Naturals

CONSTANTS
    Servers,
    Versions,
    HandoverSince,
    ProtocolTwoSince,
    ExtensionProtocols,
    GraceOnTakeOver,
    TimelyHandover,
    MaxExits,
    MaxExtensionDrops

None == "none"

Capable(v) == v >= HandoverSince

Protocol(v) == IF v >= ProtocolTwoSince THEN 2 ELSE 1

VARIABLES
    version,
    status,
    role,
    upstream,
    listener,
    takeoverFrom,
    extension,
    extensionProtocol,
    grace,
    exits,
    extensionDrops

vars ==
    <<version, status, role, upstream, listener, takeoverFrom, extension,
      extensionProtocol, grace, exits, extensionDrops>>

Alive(s) == status[s] = "alive"

RelaysOf(h) == {s \in Servers : role[s] = "relay" /\ upstream[s] = h}

TakeoverPending == \E s \in Servers : takeoverFrom[s] # None

Init ==
    /\ version \in [Servers -> Versions]
    /\ status \in [Servers -> {"notStarted", "alive"}]
    /\ role = [s \in Servers |-> "none"]
    /\ upstream = [s \in Servers |-> None]
    /\ listener = None
    /\ takeoverFrom = [s \in Servers |-> None]
    /\ extension = None
    /\ extensionProtocol \in ExtensionProtocols
    /\ grace = [s \in Servers |-> FALSE]
    /\ exits = 0
    /\ extensionDrops = 0

Start(s) ==
    /\ status[s] = "notStarted"
    /\ status' = [status EXCEPT ![s] = "alive"]
    /\ UNCHANGED <<version, role, upstream, listener, takeoverFrom, extension,
                   extensionProtocol, grace, exits, extensionDrops>>

Establish(s) ==
    /\ Alive(s)
    /\ role[s] = "none"
    /\ TimelyHandover => ~TakeoverPending
    /\ IF listener = None
       THEN /\ listener' = s
            /\ role' = [role EXCEPT ![s] = "host"]
            /\ UNCHANGED upstream
       ELSE /\ role' = [role EXCEPT ![s] = "relay"]
            /\ upstream' = [upstream EXCEPT ![s] = listener]
            /\ UNCHANGED listener
    /\ UNCHANGED <<version, status, takeoverFrom, extension, extensionProtocol,
                   grace, exits, extensionDrops>>

HandOver(h, r) ==
    /\ listener = h
    /\ role[h] = "host"
    /\ r \in RelaysOf(h)
    /\ Capable(version[h])
    /\ version[r] > version[h]
    /\ listener' = None
    /\ role' = [role EXCEPT ![h] = "handing"]
    /\ takeoverFrom' = [takeoverFrom EXCEPT ![r] = h]
    /\ UNCHANGED <<version, status, upstream, extension, extensionProtocol,
                   grace, exits, extensionDrops>>

TakeOver(r) ==
    /\ takeoverFrom[r] # None
    /\ takeoverFrom' = [takeoverFrom EXCEPT ![r] = None]
    /\ IF listener = None /\ r \in RelaysOf(takeoverFrom[r])
       THEN /\ listener' = r
            /\ role' = [role EXCEPT ![r] = "host"]
            /\ upstream' = [upstream EXCEPT ![r] = None]
            /\ grace' = [grace EXCEPT ![r] = GraceOnTakeOver /\ extension # None]
       ELSE UNCHANGED <<listener, role, upstream, grace>>
    /\ UNCHANGED <<version, status, extension, extensionProtocol, exits,
                   extensionDrops>>

Disconnect(h) ==
    /\ role' = [s \in Servers |-> IF s = h \/ s \in RelaysOf(h) THEN "none" ELSE role[s]]
    /\ upstream' = [s \in Servers |-> IF s = h \/ upstream[s] = h THEN None ELSE upstream[s]]
    /\ extension' = IF extension = h THEN None ELSE extension
    /\ takeoverFrom' = [s \in Servers |->
                           IF s = h \/ takeoverFrom[s] = h THEN None ELSE takeoverFrom[s]]

FinishHandover(h) ==
    /\ role[h] = "handing"
    /\ TimelyHandover => \A s \in Servers : takeoverFrom[s] # h
    /\ Disconnect(h)
    /\ grace' = [s \in Servers |->
                    IF extension = h /\ (s = h \/ s \in RelaysOf(h)) THEN TRUE ELSE grace[s]]
    /\ UNCHANGED <<version, status, listener, extensionProtocol, exits,
                   extensionDrops>>

Exit(s) ==
    /\ Alive(s)
    /\ exits < MaxExits
    /\ status' = [status EXCEPT ![s] = "exited"]
    /\ exits' = exits + 1
    /\ listener' = IF listener = s THEN None ELSE listener
    /\ Disconnect(s)
    /\ grace' = [t \in Servers |->
                    IF t = s THEN FALSE
                    ELSE IF extension = s /\ t \in RelaysOf(s) THEN TRUE
                    ELSE grace[t]]
    /\ UNCHANGED <<version, extensionProtocol, extensionDrops>>

ExtensionConnect ==
    /\ extension = None
    /\ listener # None
    /\ Protocol(version[listener]) = extensionProtocol
    /\ extension' = listener
    /\ grace' = [s \in Servers |->
                    IF s = listener \/ s \in RelaysOf(listener) THEN FALSE ELSE grace[s]]
    /\ UNCHANGED <<version, status, role, upstream, listener, takeoverFrom,
                   extensionProtocol, exits, extensionDrops>>

ExtensionDisconnect ==
    /\ extension # None
    /\ extensionDrops < MaxExtensionDrops
    /\ extension' = None
    /\ extensionDrops' = extensionDrops + 1
    /\ grace' = [s \in Servers |->
                    IF s = extension \/ s \in RelaysOf(extension) THEN TRUE ELSE grace[s]]
    /\ UNCHANGED <<version, status, role, upstream, listener, takeoverFrom,
                   extensionProtocol, exits>>

Progress ==
    \/ \E s \in Servers : Establish(s) \/ TakeOver(s) \/ FinishHandover(s)
    \/ \E h, r \in Servers : HandOver(h, r)
    \/ ExtensionConnect

Environment ==
    \/ \E s \in Servers : Start(s) \/ Exit(s)
    \/ ExtensionDisconnect

Next == Progress \/ Environment

Fairness ==
    /\ \A s \in Servers :
          /\ WF_vars(Establish(s))
          /\ WF_vars(TakeOver(s))
          /\ WF_vars(FinishHandover(s))
          /\ \A r \in Servers : WF_vars(HandOver(s, r))
    /\ WF_vars(ExtensionConnect)

Spec == Init /\ [][Next]_vars /\ Fairness

TypeOK ==
    /\ version \in [Servers -> Versions]
    /\ status \in [Servers -> {"notStarted", "alive", "exited"}]
    /\ role \in [Servers -> {"none", "host", "relay", "handing"}]
    /\ upstream \in [Servers -> Servers \cup {None}]
    /\ listener \in Servers \cup {None}
    /\ takeoverFrom \in [Servers -> Servers \cup {None}]
    /\ extension \in Servers \cup {None}
    /\ grace \in [Servers -> BOOLEAN]

OneListener == listener # None => role[listener] = "host" /\ Alive(listener)

CanReach(s) ==
    \/ role[s] \in {"host", "handing"} /\ extension = s
    \/ role[s] = "relay" /\ upstream[s] = extension

KeepsBrowserOrWaits(s) ==
    (Alive(s) /\ CanReach(s) /\ Alive(s)') => (CanReach(s)' \/ grace'[s])

BrowserNeverSilentlyLost == [][\A s \in Servers : KeepsBrowserOrWaits(s)]_vars

AnyAlive == \E s \in Servers : Alive(s)

NewestCapableHosts ==
    \E h \in Servers :
        /\ listener = h
        /\ \/ ~Capable(version[h])
           \/ \A s \in Servers : Alive(s) => version[s] <= version[h]

EventuallyNewestHosts == <>[](~AnyAlive \/ NewestCapableHosts)

Servable == \E s \in Servers : Alive(s) /\ Protocol(version[s]) = extensionProtocol

EventuallyServed == <>[](extension # None \/ ~Servable)
=============================================================================

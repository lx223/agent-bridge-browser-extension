---------------------------- MODULE BridgeCalls ----------------------------
EXTENDS Naturals

CONSTANTS ReadOnlyInOld, ReadOnlyInNew, MaxDrops

Versions == {"old", "new"}

MaxAttempts == 3

ReadOnly(v) == IF v = "old" THEN ReadOnlyInOld ELSE ReadOnlyInNew

SameOrNewer(v) == IF v = "old" THEN Versions ELSE {"new"}

Answers == {"waiting", "ok", "error", "unknown"}

VARIABLES
    relayVersion,
    hostVersion,
    extensionVersion,
    agent,
    relayState,
    relayAttempts,
    hostUp,
    hostState,
    hostAttempts,
    hostReply,
    extensionUp,
    epoch,
    toExtension,
    running,
    fromExtension,
    executions,
    sideEffects,
    drops

vars ==
    <<relayVersion, hostVersion, extensionVersion, agent, relayState,
      relayAttempts, hostUp, hostState, hostAttempts, hostReply, extensionUp,
      epoch, toExtension, running, fromExtension, executions, sideEffects,
      drops>>

Init ==
    /\ relayVersion \in Versions
    /\ hostVersion \in Versions
    /\ extensionVersion \in Versions
    /\ agent = "waiting"
    /\ relayState = "ready"
    /\ relayAttempts = 0
    /\ hostUp = TRUE
    /\ hostState = "idle"
    /\ hostAttempts = 0
    /\ hostReply = "none"
    /\ extensionUp = TRUE
    /\ epoch = 0
    /\ toExtension = {}
    /\ running = {}
    /\ fromExtension = {}
    /\ executions = 0
    /\ sideEffects = 0
    /\ drops = 0

RelaySend ==
    /\ relayState = "ready"
    /\ hostUp
    /\ relayState' = "waiting"
    /\ relayAttempts' = relayAttempts + 1
    /\ hostState' = "ready"
    /\ hostAttempts' = 0
    /\ hostReply' = "none"
    /\ UNCHANGED <<relayVersion, hostVersion, extensionVersion, agent, hostUp,
                   extensionUp, epoch, toExtension, running, fromExtension,
                   executions, sideEffects, drops>>

HostSend ==
    /\ hostState = "ready"
    /\ hostUp
    /\ extensionUp
    /\ hostState' = "waiting"
    /\ hostAttempts' = hostAttempts + 1
    /\ toExtension' = toExtension \cup {epoch}
    /\ UNCHANGED <<relayVersion, hostVersion, extensionVersion, agent,
                   relayState, relayAttempts, hostUp, hostReply, extensionUp,
                   epoch, running, fromExtension, executions, sideEffects,
                   drops>>

ExtensionReceive ==
    \E e \in toExtension :
        /\ toExtension' = toExtension \ {e}
        /\ running' = running \cup {e}
        /\ UNCHANGED <<relayVersion, hostVersion, extensionVersion, agent,
                       relayState, relayAttempts, hostUp, hostState,
                       hostAttempts, hostReply, extensionUp, epoch,
                       fromExtension, executions, sideEffects, drops>>

ExtensionExecute ==
    \E e \in running :
        /\ running' = running \ {e}
        /\ executions' = executions + 1
        /\ sideEffects' = sideEffects + (IF ReadOnly(extensionVersion) THEN 0 ELSE 1)
        /\ fromExtension' = IF e = epoch /\ extensionUp
                               THEN fromExtension \cup {e}
                               ELSE fromExtension
        /\ UNCHANGED <<relayVersion, hostVersion, extensionVersion, agent,
                       relayState, relayAttempts, hostUp, hostState,
                       hostAttempts, hostReply, extensionUp, epoch,
                       toExtension, drops>>

HostReceive ==
    \E e \in fromExtension :
        /\ hostState = "waiting"
        /\ fromExtension' = fromExtension \ {e}
        /\ hostState' = "done"
        /\ hostReply' = "ok"
        /\ UNCHANGED <<relayVersion, hostVersion, extensionVersion, agent,
                       relayState, relayAttempts, hostUp, hostAttempts,
                       extensionUp, epoch, toExtension, running, executions,
                       sideEffects, drops>>

RelayReceive ==
    /\ relayState = "waiting"
    /\ hostUp
    /\ hostState = "done"
    /\ relayState' = "done"
    /\ agent' = hostReply
    /\ UNCHANGED <<relayVersion, hostVersion, extensionVersion, relayAttempts,
                   hostUp, hostState, hostAttempts, hostReply, extensionUp,
                   epoch, toExtension, running, fromExtension, executions,
                   sideEffects, drops>>

HostLosesExtension ==
    IF hostState = "waiting"
    THEN IF ReadOnly(hostVersion) /\ hostAttempts < MaxAttempts
         THEN /\ hostState' = "ready"
              /\ hostReply' = hostReply
         ELSE /\ hostState' = "done"
              /\ hostReply' = IF ReadOnly(hostVersion) THEN "error" ELSE "unknown"
    ELSE UNCHANGED <<hostState, hostReply>>

ExtensionDrops(newVersion) ==
    /\ extensionUp
    /\ drops < MaxDrops
    /\ extensionUp' = FALSE
    /\ extensionVersion' = newVersion
    /\ epoch' = epoch + 1
    /\ drops' = drops + 1
    /\ toExtension' = {}
    /\ fromExtension' = {}
    /\ HostLosesExtension
    /\ UNCHANGED <<relayVersion, hostVersion, agent, relayState, relayAttempts,
                   hostUp, hostAttempts, running, executions, sideEffects>>

ExtensionDisconnect == ExtensionDrops(extensionVersion)

ExtensionUpdate ==
    /\ running = {}
    /\ \E v \in SameOrNewer(extensionVersion) : ExtensionDrops(v)

ExtensionReconnect ==
    /\ ~extensionUp
    /\ hostUp
    /\ extensionUp' = TRUE
    /\ UNCHANGED <<relayVersion, hostVersion, extensionVersion, agent,
                   relayState, relayAttempts, hostUp, hostState, hostAttempts,
                   hostReply, epoch, toExtension, running, fromExtension,
                   executions, sideEffects, drops>>

HostGoesAway ==
    /\ hostUp
    /\ drops < MaxDrops
    /\ hostUp' = FALSE
    /\ drops' = drops + 1
    /\ hostState' = "idle"
    /\ hostAttempts' = 0
    /\ hostReply' = "none"
    /\ extensionUp' = FALSE
    /\ epoch' = epoch + 1
    /\ toExtension' = {}
    /\ fromExtension' = {}
    /\ IF relayState = "waiting"
       THEN IF ReadOnly(relayVersion) /\ relayAttempts < MaxAttempts
            THEN /\ relayState' = "ready"
                 /\ agent' = agent
            ELSE /\ relayState' = "done"
                 /\ agent' = IF ReadOnly(relayVersion) THEN "error" ELSE "unknown"
       ELSE UNCHANGED <<relayState, agent>>
    /\ UNCHANGED <<relayVersion, hostVersion, extensionVersion, relayAttempts,
                   running, executions, sideEffects>>

NewHost ==
    /\ ~hostUp
    /\ hostUp' = TRUE
    /\ hostVersion' \in Versions
    /\ UNCHANGED <<relayVersion, extensionVersion, agent, relayState,
                   relayAttempts, hostState, hostAttempts, hostReply,
                   extensionUp, epoch, toExtension, running, fromExtension,
                   executions, sideEffects, drops>>

Progress ==
    \/ RelaySend
    \/ HostSend
    \/ ExtensionReceive
    \/ ExtensionExecute
    \/ HostReceive
    \/ RelayReceive
    \/ ExtensionReconnect
    \/ NewHost

Failure ==
    \/ ExtensionDisconnect
    \/ ExtensionUpdate
    \/ HostGoesAway

Next == Progress \/ Failure

Spec == Init /\ [][Next]_vars /\ WF_vars(Progress)

TypeOK ==
    /\ relayVersion \in Versions
    /\ hostVersion \in Versions
    /\ extensionVersion \in Versions
    /\ agent \in Answers
    /\ relayState \in {"ready", "waiting", "done"}
    /\ relayAttempts \in 0..MaxAttempts
    /\ hostState \in {"idle", "ready", "waiting", "done"}
    /\ hostAttempts \in 0..MaxAttempts
    /\ hostReply \in {"none", "ok", "error", "unknown"}
    /\ toExtension \subseteq 0..MaxDrops
    /\ running \subseteq 0..MaxDrops
    /\ fromExtension \subseteq 0..MaxDrops

AtMostOneSideEffect == sideEffects <= 1

OkMeansExecuted == agent = "ok" => executions >= 1

PlainErrorMeansNoSideEffect == agent = "error" => sideEffects = 0

EveryCallIsAnswered == <>(agent # "waiting")
=============================================================================

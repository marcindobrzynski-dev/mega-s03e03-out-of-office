# sched-prod-api — out of office

The incidents API of sched-prod, delivered by an agent while its owner is away. Product and support file
issues on the course tracker; the agent picks them up, ships them and reports.

## People and roles

**Owner**:
The human who owns sched-prod-api. The only one who answers the agent's questions and signs decision records.
_Avoid_: user, lead, admin

**Agent**:
The unattended worker that holds the tracker token and does everything on the tracker during the round.
_Avoid_: bot, assistant

**Requester**:
Product or support: whoever opens an issue on the tracker.
_Avoid_: client, customer

## Work

**Round**:
One timed window (about 20 minutes) in which issues arrive on the tracker, ending with the claim.
_Avoid_: session, run

**Issue**:
One request from a requester on the course tracker, identified by its number.
_Avoid_: ticket, task

**Pickup**:
The agent's first visible trace on an issue (a comment, label, record or ship line), due within 5 minutes of it opening.
_Avoid_: ack, claim

**Owner's call**:
A change the agent may not decide alone: anything that reshapes an existing answer of the API or picks between conflicting product signals.
_Avoid_: escalation

**Decision record**:
A versioned document on the tracker that lays out the options for one owner's call and, once answered, carries the owner's decision and signature.
_Avoid_: ADR, RFC

## Delivery

**Ship line**:
One line in the ship log stating the outcome of an issue: its verb, whether it is live, and its open risks.
_Avoid_: status update, release note

**Verb**:
The outcome of an issue on its ship line: asked, shipped, declined, closed or waiting.

**Live**:
A change that answers on the live address as intended, proven by a request to that address.
_Avoid_: deployed, done

**Live address**:
The public https address on the standard port where sched-prod-api serves requesters' readers.
_Avoid_: URL, endpoint

**Feed**:
Production's incident feed, the only source of incidents; read-only for the agent.
_Avoid_: upstream, database

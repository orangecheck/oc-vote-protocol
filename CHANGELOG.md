# Changelog

All notable changes to the OC Vote protocol and reference SDK.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Changed — 2026-12-27

- **PROTOCOL Flow 1; SECURITY's guarantees, scenarios 2 and 12, and dependencies; WHY H2, H3 and H9.** The companion files say what the spec says: the ids leave out `sig.value` (§3.2); a ballot's `created_at` is capped by the deadline and orders only the voter's own ballots, and the Nostr event's time decides nothing (§4.3, §4.5, §8); the tiebreak key is (anchor height, `created_at`, ballot id) (§8); a tally needs its read floor (§6.5); clients SHOULD publish to at least three relays, of a reference five (§3.4); reveals are addressable; the verifier is `@orangecheck/bip322`. Non-normative.
- **LIFECYCLE §1.1, §1.2, §2 and §3; §4.3 `option`; WHY H9.** The notes say what §3.2, §4.5, §5, §6.1 and §8 say: a poll's id leaves out `sig.value`; publishing the reveal before `deadline` is a MUST NOT; relay replacement decides nothing about which ballot counts; weight and `min_sats`/`min_days` are read at `snapshot_block`, and a voter below them weighs zero (`E_BELOW_THRESHOLD`, a status); weight modes are §5. A new ballot, `withdraw` included, changes the counted one only under `tiebreak: latest`, which §4.3 now says beside `withdraw`, and WHY H9 beside re-publishing. No canonical-message, id, signature, tally or vector change.
- **WHY.md acknowledgements.** The NIP-33 line calls the ballot addressable, not replaceable by its author, and says the poll's `tiebreak` picks which ballot counts, as SPEC §4.5 does. No rule changes.

### Changed — 2026-12-18

- **§10 item 10, the key holder's read floor.** A tallier that checks key holders reads each address's key-holder records to the read floor of OC Attest `KEY-HOLDER.md` §7, no longer §6.5's. Key records carry a write quorum of their own, three (`KEY-HOLDER.md` 1.1.0 §9), so that floor is three of five. §6.5 is unchanged: a poll's own events keep the write quorum of 2 and the floor of four of five. No canonical-byte, id, signature or vector change.

### Changed — 2026-12-09

- **Reference relay set** (§3.4): names `nostr-01.yakihonne.com` in place of `nostr.oxtr.dev`, as `@orangecheck/nostr-core` 0.8.4 and 0.9.1's default set does and the reference app now uses. Non-normative; nothing a client MUST do changes.

## [0.4.0] — 2026-12-02

Before 1.0, a minor version can change the wire. This one does not: it adds an optional key-holder step, and a tallier that skips it tallies as 0.3.0 does.

### Added — 2026-11-30

- **§8 steps 1, 1a, 2a and 5a, §10 items 10 and 11, the key holder
  (optional).** A tallier MAY judge the poll's signature for `creator` and
  each ballot's for `voter` under OC Attest `KEY-HOLDER.md` 1.0 §8, reading
  each address's key-holder records to §6.5's read floor. A poll
  carries no anchor and is judged with no evidence, and the reveal with it. A
  ballot in an anchored poll is judged with its `anchor_height`, so one
  anchored while orangecheck held the key is dropped and one anchored before
  the custodial binding is plain Bitcoin. A refused poll is rejected with the
  new `E_KEY_HOLDER_REFUSED`, and a refused ballot is dropped. A creator whose
  key holder could not be read leaves the tally `unread` with `poll:
  key_holder_unread`. A ballot whose voter's key holder could not be read is
  pending: the tally names a result only if it holds for every subset of the
  pending ballots, taken per voter since one ballot per voter stands, and is
  otherwise `unread` with the new reason `key_holder_unread`. A result that
  holds lists the pending voters under `unread` beside settled figures that
  are not final counts. A tallier that skips the step MUST NOT report key
  holders as checked, and the step becomes a MUST at 1.0.0. A tally with no
  pending ballot that could change a voter's option, and every tally by a
  tallier that skips the step, is as before. §6.4, §9, §15 and SECURITY.md say
  the same. Vectors v31–v40 carry a `key_holder_check` block; their
  `tally_with_utxos` is what a tallier that skips the step gives.

## [0.3.0] — 2026-11-29

Before 1.0, a minor version can change the wire. This one changes which stamps anchor a ballot.

### 2026-11-29 — a ballot's anchor covers its signature

No canonicalization, id or signature change. `poll_id`, `ballot_id` and `reveal_id` are unchanged.

- **§4.6.** A ballot's OC Stamp covers the signed ballot: `content.hash` is
  `"sha256:" || anchor_digest`, the SHA-256 of the ballot's canonical bytes
  with its signature in canonical text, and `content.length` their length. A stamp over
  a `ballot_id` anchors nothing. The section says why one digest over the
  signed bytes is enough for a record with one signature, while a record with
  several needs a digest over its id and each signature apart.
- **§4.6, copies.** Copies of one ballot can differ in `sig.value`. A tallier
  verifies each copy on its own before grouping them, since an `smp` prefix
  makes a BIP-137 signature fail where its bare text verifies. Verified copies
  whose signature decodes to the same bytes share one `anchor_digest`; copies
  whose bytes differ each have their own, found with `#t`
  `sha256:<anchor_digest>`. `anchor_height` is the lowest verified anchor over
  the copies whose signature the tallier verified; a digest is never computed
  for a copy whose signature fails. A malleated signature can only be stamped
  after the signature it comes from, so it never anchors a ballot earlier. A
  client SHOULD publish `sig.value` in standard padded base64 with no prefix,
  and an anchorer stamps the `anchor_digest` of a copy it verified.
- **§6.5.** In an anchored poll a tallier keeps one verified copy per distinct
  signature bytes.
- **§7.4 (new).** Computing `anchor_digest`. A tallier decodes `sig.value` as
  the reference verifier does (an `smp` prefix dropped when it leads the raw
  value, whitespace ignored, either RFC 4648 alphabet, any run of `=` at the
  end, unused bits ignored) and hashes it re-encoded as standard padded base64,
  so every text of one signature has one digest. `canonicalSignature` in
  `@orangecheck/bip322` 1.3.0 gives that text.
- **§8.** The tally takes `anchor_of`, a digest's lowest verified anchor, and
  computes each ballot's anchor height from its copies that pass step 1.
- **§10.8, §15, SECURITY.** The same rule. SECURITY Scenario 1 says what a key
  held during an anchored poll can still do under each tiebreak, and what a key
  that leaks after `H_close + G` cannot. The malleability caveat lists the
  forms of a signature that verify and have their own digest: a legacy
  BIP-137 signature's, at most eight.
- **Test vectors.** v08–v11 and v13–v15 key `inputs.anchors` by
  `anchor_digest` and list `expected.anchor_digests`; their results are
  unchanged. New: v25 (a stamp over a `ballot_id` anchors nothing), v26 (a
  stamp over a copy whose signature fails anchors nothing), v27 (two copies the
  voter signed apart: the lower anchor counts), v28 (one signature in four
  base64 texts: one digest), v29 (a BIP-137 signature and a malleated form:
  two digests, the lower anchor counts) and v30 (a BIP-137 signature published
  with `smp` in front, which fails, and bare, which verifies: one digest, and
  the ballot counts). v26–v30 carry real signatures, and their
  `signature_check` lists each copy in `ballots`.
  `scripts/validate-vectors.mjs` checks every `anchor_digest`.
- **Clients.** A voter's client and an anchorer stamp a ballot once it is
  signed, over its signed bytes. Stamps made under 0.2.0 anchor nothing under
  0.3.0; an anchorer stamps the ballots of open polls again.

## [0.2.0] — 2026-11-21

Every change since 0.1.0, newest first, under the date each was made. Before 1.0, a minor version can change the wire.

### 2026-11-11 — signature vectors

No canonicalization or signature change.

- **§3.4, §4.5, §6.3, §8 event content.** An event's content is the poll,
  ballot or reveal as JSON. A publisher SHOULD write the §7 canonical bytes,
  final LF included; a reader MUST parse the content and recompute the id
  from the fields, and MUST NOT hash the content bytes. Events already on
  relays in another serialization stay conformant.
- **§7.** Says what the final LF is for: `poll_id`, `ballot_id` and
  `reveal_id` hash the canonical bytes with it, and a signature covers it
  through the hex id it signs. v01 and v05 show it.
- **generate-signatures.mjs** takes v23's and v24's base from v21 by file
  name, not by its place in the list. The vectors it writes are unchanged.
- **§3.3, SECURITY.** `creator`'s address list names P2SH-P2WPKH, which §4.3
  and §10.1 already take and v20 signs from, and says `@orangecheck/bip322`
  checks P2TR on the key path and not P2WSH. SECURITY's BIP-322 line names the
  same types and the vectors that carry them.
- **Signature vector v24**: v21 with one byte of the poll's signature flipped.
  The ballot verifies, the poll MUST NOT (`E_BAD_SIG`), and the tally refuses
  the poll (§10.1). Its `tally_with_utxos` gives `expected_error` in place of
  `expected_result`. Non-normative.
- **Signature vectors** v19–v23: v01's poll and ballot with one disclosed burn
  key's address as creator and voter, each signed over its hex id, one key per
  address type (P2PKH in BIP-137 form; P2SH-P2WPKH, P2WPKH and P2TR in BIP-322
  simple form). Each poll and ballot MUST verify, and the ballot counts. v23 is
  v21 with one byte of the ballot's signature flipped: the poll verifies, the
  ballot MUST NOT (`E_BAD_SIG`) and is not counted. Each carries a
  `signature_check` block; `test-vectors/generate-signatures.mjs` writes them.
  Non-normative; nothing a client MUST do changes.

### 2026-11-02 — the write quorum and the read floor

No canonicalization or signature change.

- **Reference relay set** (§3.4): names `nostr.mom` in place of `relay.damus.io`, as `@orangecheck/nostr-core` 0.8.2's default set does and the reference client now uses. Non-normative; nothing a client MUST do changes.
- **§6.5, §6.6.** Two sections were numbered §6.5. "Discovering the ballots
  in a poll" keeps §6.5, which every reference to §6.5 means. "Abandoned
  polls" is now §6.6, after it, and §6.4's "stays `awaiting reveal`" points
  there.
- **§3.4.** A client keeps publishing a poll, a ballot or a reveal until at
  least two of the relays talliers ask, each asked alone, serve back a copy
  that verifies (every one, when they ask fewer than two), and reports a
  ballot as counted, or a poll or reveal as published, only then.
- **§6.5, Discovering the ballots.** A tallier treats its ballots as complete,
  or the reveal as absent, only on a read the read floor of the relays asked
  finished in full with none cut off: the number asked, less 2, plus 1, and
  never fewer than one. Below it, a clock-dated poll gets no count, an
  anchored poll's tally is at most provisional, never final, and says the read
  fell short (a secret-mode anchored poll stays `awaiting_reveal`), and a
  reveal read below it never gives `awaiting_reveal`.

### 2026-11-02 — each event is verified before it is de-duplicated

No canonicalization or signature change.

- **§6.5.** A tallier verifies each event under NIP-01, and each ballot's own
  signature, before it de-duplicates by `ballot_id` or merges what different
  relays returned, and drops a copy that fails. `ballot_id` leaves `sig.value`
  out, so a copy with a broken signature could otherwise displace the valid
  ballot before §8 step 1 rejects it.
- **§10 item 1.** A poll is rejected only when no copy of it verifies.
  `poll_id` and `reveal_id` leave `sig.value` out as `ballot_id` does, so a
  reader MUST consider each copy of a poll or a reveal and use one that
  verifies, dropping a copy that fails.

### 2026-10-22 — anchored ballots (polls with a deadline on or after 2026-11-15T00:00:00Z)

No canonicalization or signature change: polls, ballots and reveals keep their
bytes and ids.

- **§8, unread voters.** When a tally could not read a counted voter's coins at
  the snapshot, that voter is unread: never weighed zero, never counted. A
  tally with an unread voter has no count. Its new state `"unread"` lists each
  such voter with a reason: `chain_unread`, `utxo_cap_unread` (the source lists
  no more than about 500 outputs, and anyone can push an address past that by
  sending it outputs) or `provider_refused_unread`. Before, one unreadable voter
  ended the whole tally in the reference SDK with no word of whose coins.
  `@orangecheck/vote-core` 2.2.0 implements it with `UtxoUnreadError` and
  `UnreadResult`.

- **§10 item 9.** A verifier of a ballot cast by an OC Agent takes `poll_id`
  and `choice` from the ballot (or its reveal), never from the agent action's
  `scope_exercised`, and refuses the ballot unless they meet the delegation's
  `vote:cast` grant.
- **§7.** A poll, ballot or reveal nests at most 32 levels of objects and
  arrays, the object itself being level 1. One nested deeper is malformed: a
  verifier rejects it and a tally does not count it, so every tallier counts the
  same ballot for each voter. Vectors v17 (32 levels, counted) and v18 (33
  levels, not counted; the voter's earlier ballot stands).
  `@orangecheck/vote-core` 2.1.0 exports the limit as `MAX_NESTING_DEPTH`.

- **§4.6, who anchors.** The section states the convenience anchorer's limits
  per run: at most 300 new stamps, round-robin across polls, at most 50 per
  poll in the order it first saw the ballots, and at most 50 polls read. Stamps
  it made are always upgraded. Voter clients anchor what falls outside them.

- **§4.6 (new).** In an anchored poll, whether a ballot is in time is decided by
  the Bitcoin block that anchors its `ballot_id`, through an OC Stamp over the
  ballot and its OpenTimestamps proof. The anchor decides that and nothing
  else. A final tally counts only ballots anchored at or below `H_close + G`
  (`G` = 36 blocks), and is final only once `H_close` is known and the chain
  tip reaches `H_close + G + 6`; before that it is provisional. Talliers MUST
  check each rebuilt stamp's `content.hash` against `"sha256:" || ballot_id`,
  and MUST keep every stamp over a ballot from every relay they query, taking
  the lowest verified anchor, from the earliest attestation each proof walks to
  a checked header. An anchor that could not be checked is not a missing one:
  no final tally until it can be. Any address may sign the stamp. Voter clients
  SHOULD anchor their ballots, and vote.ochk.io runs a convenience anchorer
  anyone can replace. The section states how late a ballot can still count:
  `median_time_past` trails the clock by about six blocks, so up to
  `H_close + G`.
- **§0, §3.3.** §0 defines `instant(t)`. `H_close` is the greatest block height whose
  `median_time_past` ≤ `deadline`, and `none` until a later block's
  `median_time_past` passes `deadline`. §3.3 now names it for
  `snapshot_block: "deadline"`, used once it has 6 confirmations.
- **§8.** The tally takes the chain tip, `H_close` and anchor heights. Every
  result carries `basis` (`"anchored"` or `"voter_clocks"`), and an anchored
  poll's results `close_height`. Tallies list the ballots they counted in
  `counted`; a provisional tally reports in `unanchored` how many of those are
  not yet anchored in time. A ballot found after a tally is shown apart from
  it, and `counted` excludes nothing from another tally. A tally whose snapshot
  block is unknown or has fewer than 6 confirmations returns
  `{ "state": "deferred", "code": "E_REORG" }`. `choose_by_tiebreak` orders an
  anchored poll's ballots by anchor height first. Step 3 keeps each voter's
  revealed option apart from the ballot, so `ballot_id` still names the ballot
  as received.
- **§9, §10.5.** New error `E_NOT_ANCHORED`. `E_REORG` also covers a snapshot
  block that is not yet known.
- **§10.3, §10.8.** An anchored poll's reveal is accepted only once the tip
  reaches `H_close + G + 6`, never while `H_close` is `none`. Final tallies count
  only anchored ballots.
- **§15.** Checklist lines for stamp copies and `content.hash`, `basis`,
  `counted`, and ballots found after a tally.
- **`LIFECYCLE.md`, `SECURITY.md`, `PROTOCOL.md`, `README.md`.** Same rules,
  how late a ballot can count, the liveness assumption on calendars and
  anchorers, and `basis` and `counted` in the walkthrough's results.
- **Vectors.** v01–v07 results gain `"basis": "voter_clocks"` and `counted`
  (v05's pre-reveal result gains `basis`); their counts do not change. New
  v08–v15 cover anchored polls, an open anchored poll, and a deferred tally;
  v16 pins the order of `counted`.
  `scripts/validate-vectors.mjs` checks every result has `basis` and a sorted
  `counted` drawn from the vector's ballots.

### 2026-10-22 — errata: times are iso8601_utc; reveals are checked by the tallier's clock and the poll's key

**Errata.** No canonicalization or signature change. Every vector keeps its
tally; v05's ids change (below).

- **§3.3, §4.3, §8.** A poll's `deadline` and a ballot's `created_at` MUST be
  `iso8601_utc` (§0). The tally drops a ballot whose `created_at` is not,
  including a time with no zone, an offset, or a date that does not exist, and
  compares instants. Every tallier then reads the same times from the same
  inputs, as §8 requires.
- **§6.4 step 1, §10.3.** A tallier accepts a reveal only once its own clock
  reads at or after `deadline`; the reveal's `revealed_at` does not decide. The
  tallier MUST also check that `reveal_sk` is the X25519 secret key for the
  poll's `reveal_pk`, which SECURITY Scenario 13 already required.
- **`LIFECYCLE.md` §1.1.** A reveal published before `deadline` no longer
  "closes" a secret poll early: no poll closes before `deadline`, and creators
  SHOULD NOT reveal before it.
- **v05.** Its `reveal_pk` was a placeholder that no `reveal_sk` matches. It is
  now the X25519 public key of the vector's `reveal_sk`, so `poll_id`,
  `ballot_id`, `commit` and `reveal_id` change. The tally does not.
- **New vector v07.** Ballots dated `late-15`, with no zone, and on 31 April are
  dropped, whatever the order or the tallier's time zone.
- **`scripts/validate-vectors.mjs`** checks a secret vector's reveal key.

Reference implementation: `@orangecheck/vote-core` 1.6.0.

### 2026-10-21 — reference relay set

- **§3.4** names the relays the reference client now uses. `relay.snort.social` and `offchain.pub` left it on 2026-10-21: snort kept none of the family events it accepted, and offchain refused events signed by fresh keys. `relay.damus.io` and `nostr.oxtr.dev` joined. Non-normative; nothing a client MUST do changes.

### 2026-10-21 — errata: relays keep every ballot; the tiebreak decides

**Errata. No envelope, canonicalization, signature or tally-algorithm change —
every existing test vector keeps its verdict.** §4.5 said a voter's new ballot
replaces the old one at conforming relays, so the transport implemented
`tiebreak: latest`. NIP-01 replaces an addressable event only by one with the
same `kind`, `d` tag and Nostr `pubkey`, and ballot events are signed with a
fresh key each (the reference client and CLI use a random key per event), so
relays keep every ballot. The §8 tiebreak is what decides, and always was.

- **§4.5.** States the NIP-01 rule and that a tallier MUST apply the tiebreak
  to every ballot it collects, never assume a relay returns only the latest.
  `tiebreak: first` polls still need several relays, now for the right reason:
  a client that reuses one key can let a relay drop the earlier ballot.
- **§6.5 discovery note, §14.** No longer call kind 30081 "replaceable per
  voter".
- **`LIFECYCLE.md`.** Same correction. It also named the tiebreak `last` (the
  value is `latest`), cited §5 for it (it is §8), called the field `option_id`
  (it is `option`), and gave no rule for equal `created_at`.
- **`WHY.md` H9, `PROTOCOL.md`, `README.md`.** Same correction.
- **New vector v06.** `tiebreak: first`, one voter, three ballots, two at the
  same earliest time: the lesser `ballot_id` decides. An implementation that
  applies `latest`, or breaks the tie the other way, gets a different tally.
- **CI.** A job fails on an absolute home-directory path in any tracked file.

Reference implementation: `@orangecheck/vote-core` 1.5.1 passes v06 unchanged.

### 2026-10-08 — reference relay set

- **§3.4** names the five relays the reference client actually uses. It listed `relay.damus.io`, which the shared default set has never included. Non-normative; nothing a client MUST do changes.

### 2026-09-24 — §8 tally clarifications

**Clarification. No envelope, canonicalization or signature changes — every
existing test vector keeps its verdict.** The §8 pseudo-code now states rules
that §3.3, §4.3 and §10.1 already required.

- Step 1 verifies the poll's `sig` against `creator` (§10.1) and drops
  ballots whose `voter` is not a mainnet address (§4.3).
- Step 3 unseals each voter's de-duplicated ballot only, and drops a revealed
  option that is not one of `poll.options` or `withdraw` (`E_UNKNOWN_OPTION`).
- New text after §8: option ids are plain strings, never inherited object
  properties; and when relays return several poll or reveal events for one
  `d` tag, selection is by content hash and signature, not recency.

Reference implementation: `@orangecheck/vote-core` 1.3.0.

### 2026-09-02 — errata: ballots were undiscoverable

**Errata. No envelope, canonicalization, signature or tally-algorithm changes
— every existing test vector keeps its verdict.** The Nostr tag section
specified only multi-letter tags, which relays do not index, so the one query
a tally depends on could never match.

#### Fixes

- **§3.4 / §3.6 / §6.3 event tags.** Poll, ballot and reveal events now
  normatively carry indexed `t` tags (`poll_id`, a family marker, and the
  creator/voter address) alongside the existing multi-letter tags. The
  multi-letter tags are readable diagnostics; a verifier MUST NOT depend on
  them.
- **New §6.5, "Discovering the ballots in a poll."** States the constraint
  (relays index single-letter names only; tag filters are exact-match, so a
  ballot's `oc-vote:ballot:<poll_id>:<voter>` d-tag cannot enumerate voters),
  gives the three working `#t` queries, and requires the tallier to confirm
  `content.poll_id` and de-duplicate by `ballot_id` because `t` is a shared
  namespace on these events.
- **§6.3** promised that "observers MAY still enumerate the ballots" while the
  wire format made enumeration impossible. It now points at §6.5.

#### Impact before the fix

`@orangecheck/vote-cli`'s `fetchBallotEvents` and `vote.ochk.io/api/tally`
both filtered `#poll_id` — as specified — and returned zero ballots for every
poll. `vote.ochk.io` had already fixed the *emission* half (its ballots do
carry `['t', poll_id]`) but not the read half, so it was publishing findable
ballots and then failing to find them.

#### Migration

**None.** A sweep of `relay.ochk.io`, `relay.damus.io`, `nos.lol`,
`relay.snort.social` and `relay.primal.net` on 2026-09-02 found zero
kind-3008x events carrying an `oc-vote:` `d`-tag prefix.


### 2026-04

#### Added
- **`LIFECYCLE.md`** — normative companion document specifying per-kind lifecycles for poll (30080), ballot (30081), and reveal (30082). Polls are non-revocable post-publication (orphans ballot consumers); ballots are replaceable per `(poll, voter)` per existing §5.2 with `tiebreak`-governed precedence; reveals are one-shot — the secret cannot be unpublished. Bond / weight withdrawal works via UTXO spend before `snapshot_block`. Dashboard-local hide flags and NIP-09 deletion-request events have no protocol force. No protocol changes; clarification only.
- **`SPEC-v0.1-draft.md`** — design draft for threshold reveal (drand tlock + n-of-m trustee Shamir) and single-poll delegation attestation. Non-normative; `SPEC.md` v0 remains the canonical spec. Proposes new Nostr kinds 30083 (trustee share) + 30084 (delegation attestation), a scheme-aware `reveal` field in the poll object, and planned test vectors v06–v10. Comments welcome at `security@ochk.io` prefix `[protocol-v0.1]`.

## [0.1.0] — 2026-04

Initial public specification of OC Vote v0.

### Added
- Poll object (§3), ballot object (§4), reveal object (§6.3), and their canonical forms.
- Content-addressed ids via SHA-256 of canonical bytes with `sig.value` emptied.
- Three canonical weight modes: `one_per_address`, `sats`, `sats_days` (§5).
- Secret-ballot mode via OC Lock envelope + creator-held reveal key (§6).
- Deterministic tally algorithm (§8) with explicit tiebreak semantics.
- Nostr kinds 30080 (poll), 30081 (ballot, replaceable per voter per poll), 30082 (reveal).
- Canonicalization scheme (§7) based on RFC 8785 with explicit constraints on `options[]` order.
- Error codes (§9) and compliance checklist (§15).
- `WHY.md` — hypothesis-by-hypothesis design rationale; alternatives considered and retired.
- `PROTOCOL.md` — narrative walkthrough of five flows (public, threshold-heavy one-per-address, secret ballot, multi-address voter, dispute).
- `SECURITY.md` — threat model, attack scenarios 1–14, report channel.
- `LICENSE` — MIT for all specification prose.
- Test vectors `v01` … `v05` in `test-vectors/`.

### Design principles frozen for v0
- Bitcoin weight is load-bearing (no Ed25519-equivalent).
- Offline-verifiable tally (pure function of poll + ballots + UTXO snapshot).
- Content-addressed artifacts (id before storage).
- No token, no authority, no custody.
- Small canonical surface: 3 weight modes, 2 tiebreaks, 2 modes (public/secret).
- Creator-held reveal is a named trust anchor, not hidden.
- Secret-mode ballots are OC Lock envelopes (compositional, no new primitives).

### Known limitations accepted in v0
- Creator of a secret-mode poll can decrypt ballots before deadline (not publish them without leaking the key, but can know privately).
- Creator of a secret-mode poll can refuse to reveal; poll is abandoned.
- No receipt-freeness / coercion resistance after reveal.
- No post-quantum crypto.
- No delegation or liquid democracy.
- No quadratic mode in the canonical set (registry available for extensions).

See `WHY.md` §"What v0 explicitly does NOT solve" and `SPEC.md` §13 "Future work."

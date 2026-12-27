# OC Vote Protocol v0 — Specification

**Status:** v0, still changing. Every version is in [CHANGELOG.md](./CHANGELOG.md).
**Version:** 0.4.0 (2026-12-02). 0.1.0 was published 2026-04.
**Depends on:** OrangeCheck SPEC, OC Lock SPEC (for secret-ballot mode)

---

## 0. Notation

- All bytes serialized as lowercase hex unless marked `base64url`.
- `||` denotes byte concatenation.
- `SHA256()` = SHA-256 per FIPS 180-4.
- `BIP322(addr, msg)` = BIP-322 signature of `msg` by `addr`, encoded as base64.
- `ECDH(k, P)` = X25519 per RFC 7748. Output is 32 bytes.
- `AEAD()` = AES-256-GCM per NIST SP 800-38D (12-byte IV, 16-byte tag).
- `KDF()` = HKDF-SHA256 per RFC 5869.
- `iso8601_utc` = `YYYY-MM-DDTHH:MM:SSZ` or `YYYY-MM-DDTHH:MM:SS.sssZ`.
- `instant(t)` = the moment an `iso8601_utc` string names. Times are compared as instants.
- `H_close` = the greatest block height whose `median_time_past` ≤ `deadline`; `none` until a block whose `median_time_past` is after `deadline` exists (§4.6). `G` = 36 blocks.
- Canonical JSON = UTF-8 encoded JSON with lexicographically sorted object keys, no insignificant whitespace, LF-terminated. See §7 and [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785).

## 1. Actors

- **Creator** — the party who publishes a poll.
- **Voter** — the holder of a Bitcoin address who casts a ballot.
- **Tallier** — any party who computes a result from a poll + ballot set + UTXO snapshot. Not a trusted role.
- **Directory** — a Nostr relay (or set of relays) that stores poll / ballot / reveal events.
- **Observer** — any party who wants to verify the tally independently.

The creator and a voter may be the same party. The tallier is typically "whoever's looking at the page." There is no privileged server.

## 2. Terminology

- **Poll** — the canonical object describing a single question, its options, its rules, and its deadline.
- **Ballot** — one voter's signed choice for a single poll.
- **Tally** — the deterministic output of applying the weight function to the set of valid ballots.
- **Snapshot** — the Bitcoin block height at which UTXO state is evaluated for weight computation.
- **Weight mode** — the function that maps `(address, UTXOs at snapshot)` → `non-negative integer`.
- **Reveal** — in secret-ballot mode, the published secret key that unwraps all ballots.

## 3. Poll

### 3.1 Poll object

A poll is a canonical JSON object:

```json
{
  "v": 0,
  "kind": "oc-vote/poll",
  "creator": "<btc address>",
  "question": "<single-line UTF-8 question, <= 280 bytes>",
  "options": [
    { "id": "<option id, 1-32 bytes, matching [a-z0-9_\\-]>", "label": "<UTF-8 label, <= 140 bytes>" }
  ],
  "deadline": "<iso8601_utc>",
  "snapshot_block": <positive integer | "deadline">,
  "weight_mode": "one_per_address" | "sats" | "sats_days" | "<registry name>",
  "weight_params": <object | null>,
  "min_sats": <non-negative integer>,
  "min_days": <non-negative integer>,
  "mode": "public" | "secret",
  "reveal_pk": "<32-byte hex X25519 pubkey> | null",
  "tiebreak": "latest" | "first",
  "notes": "<optional UTF-8, <= 2048 bytes> | null",
  "created_at": "<iso8601_utc>",
  "sig": {
    "alg": "bip322",
    "pubkey": "<creator btc address>",
    "value": "<base64(BIP322(creator, poll_id))>"
  }
}
```

### 3.2 Poll id

`poll_id = SHA256(canonical_bytes(poll_with_sig.value_set_to_""))` expressed as lowercase hex.

Equivalently: compute the canonical serialization with `sig.value` set to the empty string, hash it, and use that as the poll id. This id is then committed to by the `sig.value` BIP-322 signature.

### 3.3 Required fields and constraints

- `v` — MUST be `0` for v0 compliance.
- `kind` — MUST be the literal string `oc-vote/poll`.
- `creator` — MUST be a valid Bitcoin mainnet address (P2WPKH, P2SH-P2WPKH, P2TR, P2WSH, or P2PKH). `@orangecheck/bip322`, the verifier the reference packages use, checks P2TR on the key path only and does not check P2WSH, so a poll from a P2WSH creator does not verify there (§10.1).
- `question` — REQUIRED.
- `options` — MUST contain at least 2 entries. Option ids MUST be unique within the poll. Reserved option id: `"withdraw"` (see §4.3).
- `deadline` — MUST be an `iso8601_utc` string (§0), strictly in the future at the time of publication.
- `snapshot_block` — integer (a specific block height known at poll creation) or the literal string `"deadline"` (deferred to the last block at `deadline`). In the deferred case, the tallier MUST use `H_close` (§0), the greatest block height whose `median_time_past` ≤ `deadline`, and only once it has ≥ 6 confirmations.
- `weight_mode` — one of the canonical modes in §5, or a registered extension name (§11).
- `weight_params` — shape is weight_mode-dependent. See §5.
- `min_sats`, `min_days` — non-negative integers. A voter whose qualifying UTXOs do not meet `min_sats` (aged ≥ `min_days` at snapshot) contributes zero weight.
- `mode` — `"public"` means ballots contain a plaintext `option`. `"secret"` means ballots carry an encrypted option envelope; `reveal_pk` MUST be set.
- `reveal_pk` — REQUIRED when `mode == "secret"`, MUST be `null` otherwise.
- `tiebreak` — `"latest"` or `"first"`: which of a voter's ballots counts (§8 `choose_by_tiebreak`).
- `notes` — free-form UTF-8; MUST NOT affect tally.
- `created_at` — at or before publication time. SHOULD be UTC.
- `sig` — BIP-322 signature by `creator` over `poll_id`.

### 3.4 Poll publication (Nostr)

A poll is published as an **addressable** event of kind `30080`:

```
event.kind       = 30080
event.tags       = [
  ["d",          "oc-vote:poll:" || poll_id],
  ["t",          poll_id],
  ["t",          "oc-vote-poll"],
  ["t",          creator],
  ["poll_id",    poll_id],
  ["creator",    creator],
  ["deadline",   deadline],
  ["snapshot",   snapshot_block or "deadline"],
  ["mode",       "public" | "secret"]
]
event.content    = canonical_bytes(poll)     // the poll as JSON; SHOULD be these bytes (below)
event.pubkey     = ephemeral_nostr_pubkey    // per §3.5
event.created_at = unix_seconds
```

`event.content` is the poll as JSON. A publisher SHOULD write `canonical_bytes(poll)` (§7), its final LF included. A reader MUST parse the content and recompute `poll_id` from the fields (§3.2), and MUST NOT hash the content bytes: a poll's content on a relay can differ from its canonical bytes in key order, whitespace or the final LF and still be the same poll. Ballot (§4.5) and reveal (§6.3) events follow the same rule.

Clients SHOULD publish to at least three relays from a diverse set. The reference client uses `relay.ochk.io`, `nos.lol`, `relay.primal.net`, `nostr.mom` and `nostr-01.yakihonne.com`, the default set in `@orangecheck/nostr-core`. A client SHOULD keep publishing a poll, a ballot or a reveal until at least two of the relays talliers ask, each asked alone, serve back a copy that verifies, or every one of them does when talliers ask fewer than two (the write quorum the read floor in §6.5, Discovering the ballots, assumes), and SHOULD NOT report a ballot as counted, or a poll or a reveal as published, until then.

### 3.5 Nostr authorship

As in OC Lock, the Nostr event `pubkey` is not tied to the creator's Bitcoin identity; the authenticity proof is the `sig.value` BIP-322 signature verifiable against `creator`. A fresh ephemeral Nostr keypair SHOULD be derived deterministically from a poll-local secret chosen by the creator:

```
nostr_sk := HKDF(ikm=poll_local_secret, salt="oc-vote/v0/nostr-key", info=poll_id, L=32)
```

## 4. Ballot

### 4.1 Ballot object

```json
{
  "v": 0,
  "kind": "oc-vote/ballot",
  "poll_id": "<hex>",
  "voter": "<btc address>",
  "option": "<option id> | null",
  "attestation_id": "<hex of OC attestation id> | null",
  "secret": null | {
    "envelope": <oc-lock v2 envelope object>,
    "commit": "<hex sha256 of chosen option id, salted with voter + poll_id>"
  },
  "created_at": "<iso8601_utc>",
  "sig": {
    "alg": "bip322",
    "pubkey": "<voter btc address>",
    "value": "<base64(BIP322(voter, ballot_id))>"
  }
}
```

### 4.2 Ballot id

`ballot_id = SHA256(canonical_bytes(ballot_with_sig.value_set_to_""))` expressed as lowercase hex.

### 4.3 Required fields and constraints

- `v` — MUST be `0`.
- `kind` — MUST be the literal string `oc-vote/ballot`.
- `poll_id` — MUST match a known poll's id exactly. Clients MUST NOT count ballots whose `poll_id` does not resolve to a retrieved poll.
- `voter` — MUST be a valid Bitcoin mainnet address.
- `option`:
  - In `public` mode: REQUIRED. MUST be one of the poll's option ids, or the literal string `"withdraw"`, which counts for no option. Under `tiebreak: latest` it cancels the voter's ballots the tiebreak orders before it; under `tiebreak: first` one it orders later changes nothing (§8).
  - In `secret` mode: MUST be `null`. The real choice lives in `secret.envelope`.
- `attestation_id` — OPTIONAL. Non-normative: a client hint pointing at an existing OrangeCheck attestation by this voter. The authoritative check is always against the UTXO snapshot.
- `secret`:
  - In `public` mode: MUST be `null`.
  - In `secret` mode: REQUIRED. `envelope` is a valid OC Lock v2 envelope addressed to the poll's `reveal_pk` (see §6). `commit` is a binding commitment so the voter cannot claim a different option at reveal time.
- `created_at` — MUST be an `iso8601_utc` string (§0), and SHOULD be before `deadline`. The tally discards a ballot whose `created_at` is not `iso8601_utc` (for example a time with no zone, an offset, or a date that does not exist), and one with `created_at > deadline`. The voter writes `created_at`; in an anchored poll the ballot's anchor (§4.6) decides whether it is in time.
- `sig` — BIP-322 signature by `voter` over `ballot_id`.

### 4.4 The commitment in secret mode

```
commit_msg := "oc-vote/v0/commit\n"
           || "poll_id: "  || poll_id     || "\n"
           || "voter: "    || voter_addr  || "\n"
           || "option: "   || chosen_id   || "\n"
commit := hex(SHA256(commit_msg))
```

At reveal time, the tallier unseals `secret.envelope` to recover `chosen_id`, recomputes `commit_msg` + `commit`, and verifies byte-equality with `ballot.secret.commit`. Any mismatch causes the ballot to be dropped from the tally (error `E_COMMIT_MISMATCH`).

### 4.5 Ballot publication (Nostr)

A ballot is published as an addressable event of kind `30081`:

```
event.kind       = 30081
event.tags       = [
  ["d",          "oc-vote:ballot:" || poll_id || ":" || voter],
  ["t",          poll_id],
  ["t",          "oc-vote-ballot"],
  ["t",          voter],
  ["poll_id",    poll_id],
  ["voter",      voter],
  ["ballot_id",  ballot_id]
]
event.content    = canonical_bytes(ballot)   // the ballot as JSON; SHOULD be these bytes (§3.4)
event.pubkey     = ephemeral_nostr_pubkey
event.created_at = unix_seconds
```

Relays replace an addressable event only by one with the same `kind`, `d` tag **and** Nostr `pubkey` (NIP-01). Each ballot event is signed with its own ephemeral key, so a voter's second ballot does not replace the first: relays keep both. The transport decides nothing about which ballot counts. The §8 tiebreak does, and a tallier MUST apply it to every valid ballot it collects for the voter rather than assume a relay returns only the latest.

A client that reuses one Nostr key for a voter's ballots lets a relay discard all but the newest event, which can lose the ballot a `tiebreak: first` poll counts. Talliers for `tiebreak: first` polls MUST therefore query multiple relays and keep every ballot they receive. Test vector v06 pins the tiebreak, including a tie broken by `ballot_id`.

### 4.6 Anchoring a ballot

A poll whose `deadline` is on or after **2026-11-15T00:00:00Z** is an
**anchored poll**: whether a ballot is in time is decided by the Bitcoin block
that commits to the signed ballot. A poll with an
earlier deadline is **clock-dated**: it is tallied as before, by `created_at`,
and its tally says so (§8). The poll's bytes are the same either way.

**The anchor.** A ballot is anchored by an [OC Stamp v1](https://github.com/orangecheck/oc-stamp-protocol)
envelope (kind 30083) over the signed ballot:

- `content.hash` = `"sha256:" || anchor_digest(b)`, the SHA-256 of the
  ballot's canonical bytes with its signature in canonical text (§7.4): the
  whole signed ballot, nothing emptied.
- `content.length` = the length of those bytes; `content.mime` =
  `application/vnd.oc-vote.ballot+json`.
- Any address may sign the stamp: the voter, the poll's creator, or anyone. The
  stamp proves only that the signed ballot existed before its anchor block; who
  signed the stamp says nothing about the ballot.

**Why the signed bytes.** `ballot_id` leaves `sig.value` out (§4.2), so the
bytes it hashes can exist before anyone signs them, and an anchor over them
dates the text, not the voter's signature. An anchor over `anchor_digest(b)`
shows that the voter's signature existed by its block. A record that carries
several signatures, where one anchor can cover some of them and not others,
needs a digest over its id and each signature apart. A ballot carries exactly
one signature, so the canonical bytes of the signed ballot are enough. No
`anchor_digest` equals a `ballot_id`: the only canonical ballot whose SHA-256
is a `ballot_id` has an empty `sig.value`, and no such ballot verifies. A stamp
over a `ballot_id` gives no anchor.

**Copies.** Copies of one ballot share its `ballot_id` and can differ in
`sig.value`. A tallier verifies each copy on its own (§6.5, §8 step 1) before
it groups them, since the same signature bytes can verify in one text and fail
in another: an `smp` prefix makes the verifier read them as a BIP-322 simple
signature, so a BIP-137 signature with `smp` in front fails while the bare
text verifies, and anyone can publish the prefixed copy (test vector v30).
Verified copies whose `sig.value` decodes to the same signature bytes (§7.4)
are one copy, with one `anchor_digest`: another base64 text of a signature
gives no new digest and no new lookup. Verified copies whose signature bytes
differ each have their own `anchor_digest`. A voter can sign the same id twice,
and a legacy BIP-137 signature has other forms that verify (`SECURITY.md` lists
them). A malleated signature can only be made from a signature already seen,
so a stamp over it is never earlier than that signature: whichever copy's
anchor counts, it dates the voter's signature. Stamps over a copy are found with
`REQ { "kinds": [30083], "#t": ["sha256:<anchor_digest>"] }` (OC Stamp §7.1).

**Anchor height.** `anchor_height(b)` is the lowest block height among the
stamps over the copies of `b` whose signature the tallier verified (§10.1),
counting only anchors the tallier verified itself. A stamp counts toward it
only if:

- its id reconstructs (OC Stamp §8.1 step 3);
- its `content.hash`, read from the rebuilt stamp, equals
  `"sha256:" || anchor_digest(c)` for a copy `c` of `b` whose signature
  verifies. The tallier computes `anchor_digest(c)` from the copy's parsed
  fields (§3.4), never from an event's content bytes, and never for a copy whose
  signature fails. It MUST check `content.hash`: the `#t` tag that found the
  stamp is relay metadata, outside the stamp id. `content.length` and
  `content.mime` do not bear on priority;
- its proof walks from that id to a Bitcoin attestation whose block header the
  tallier checked itself (OC Stamp §6.3, §7.2 step 2). The height is that of
  the earliest such attestation in the proof, never a declared `block_height`
  that disagrees.

A tallier MUST query several relays and keep every stamp over each copy that any
of them returns, never one per ballot or one per `d` tag: several stamps can
cover one copy, and copies of one stamp carry different proofs as calendars
upgrade them. It takes the lowest height it verified across all of them, as
OC Stamp §7.2 does. The stamp's own signature (OC Stamp §8.1 step 4) does not
bear on priority, and a tallier MAY skip it. A ballot with no such stamp has no
anchor height.

An anchor the tallier could not check, because a block header could not be
read, is not a missing anchor. Until it can check every stamp it holds, a
tallier MUST NOT produce a final tally.

**What the anchor decides.** Whether a signed ballot existed in time, and
nothing else. When the ballot was published does not bear on it.

**Close.** `H_close` is the greatest block height whose `median_time_past` ≤
`deadline` (§0), the block §3.3 resolves for `snapshot_block: "deadline"`. It is
known once a block whose `median_time_past` is after `deadline` exists; until
then it is `none`. `G` is 36 blocks, about six hours, for calendar aggregation
and block inclusion.

- A final tally of an anchored poll counts a ballot only if
  `anchor_height(b) ≤ H_close + G`; any other ballot is dropped with
  `E_NOT_ANCHORED`.
- The tally is final only once `H_close` is known and the tallier's chain tip
  is at least `H_close + G + 6`. Before that it is **provisional** (§8): it
  counts every ballot that passes the other checks, anchored or not, and says
  how many of them are not yet anchored at or below `H_close + G`.

**How late a ballot can count.** `median_time_past` is the median of the last
eleven block times, so it trails the clock by about six blocks: `H_close` is
usually mined about an hour after `deadline`. A ballot dated at or before
`deadline` (§4.3) but cast after it can therefore still be anchored at or below
`H_close + G` and count.

**Who anchors.**

- A client SHOULD publish `sig.value` in standard padded base64 with no
  whitespace and no prefix (RFC 4648 §4). An anchorer stamps the
  `anchor_digest` (§7.4) of a copy whose signature it verified, never the bytes
  of a copy as it was published: a stamp over other bytes anchors nothing.
- A voter's client SHOULD stamp each ballot it publishes, once signed, submit
  the stamp id to at least two calendars (OC Stamp §6.1), publish the stamp, and republish it
  once upgraded (OC Stamp §7.2). As the deadline nears it SHOULD tell its voter
  when their ballot has no confirmed anchor yet.
- Anyone may anchor any ballot they can see. **vote.ochk.io runs a convenience
  anchorer** that stamps every ballot it observes for an open anchored poll and
  publishes the stamps. It is named here because a voter may rely on it for
  liveness; it is never required, anyone can run another, and a tally depends
  only on the anchors, not on who made them. It works within published limits,
  per run (every ten minutes): at most 300 new stamps, shared round-robin across
  polls, and at most 50 per poll, in the order it first saw the ballots (never
  by a date a publisher chose); at most 50 polls read, chosen at random when
  more are open. What a limit leaves waits for a later run, and every stamp it
  made is upgraded and republished whatever the limits. Its health page says
  when a limit left work, and voters' clients anchor their own ballots, as
  above.
- The OpenTimestamps calendars are trusted for liveness only: they can delay a
  proof, not backdate one (OC Stamp §11.3).

## 5. Weight modes

### 5.1 Definitions

Given a voter's address `a` and the set `U(a, H)` of UTXOs controlled by `a` at snapshot block height `H`:

```
qualifying_utxos(a, H, min_days) :=
  { u ∈ U(a, H) : age_days(u, H) ≥ min_days }

total_qualifying_sats(a, H, min_days) :=
  sum of u.value for u in qualifying_utxos(a, H, min_days)
```

where `age_days(u, H)` is `(H - u.confirmed_height) * 10 / (60 * 24)` rounded down, treating each Bitcoin block as 10 minutes on average. Implementations SHOULD use block timestamps where available; a canonical implementation is provided in §7.3.

### 5.2 `one_per_address`

```
if total_qualifying_sats(a, H, poll.min_days) >= poll.min_sats:
    weight(a) = 1
else:
    weight(a) = 0
```

No `weight_params`.

### 5.3 `sats`

```
let S = total_qualifying_sats(a, H, poll.min_days)
if S >= poll.min_sats:
    weight(a) = S
else:
    weight(a) = 0
```

No `weight_params`.

### 5.4 `sats_days`

```
let U = qualifying_utxos(a, H, poll.min_days)
let S = sum(u.value for u in U)
if S < poll.min_sats:
    weight(a) = 0
else:
    let cap = weight_params.cap_days    // positive integer; REQUIRED
    weight(a) = sum(
      u.value * min(age_days(u, H), cap)
      for u in U
    )
```

`weight_params` MUST be an object with `cap_days` (positive integer). The cap prevents a single ancient UTXO from drowning out all fresh commitments.

## 6. Secret-ballot mode

### 6.1 Reveal keypair

The poll creator generates a fresh X25519 keypair `(reveal_sk, reveal_pk)`. `reveal_pk` is published in the poll (`poll.reveal_pk`). `reveal_sk` MUST be stored securely and not published before `deadline`.

### 6.2 Sealing an option

The voter encrypts their chosen option id using the OC Lock v2 envelope format with a synthetic recipient whose `device_pk` is the poll's `reveal_pk`:

```
synthetic_recipient := {
  address:   "oc-vote:reveal:" || poll_id,
  device_id: "reveal",
  device_pk: poll.reveal_pk
}
```

The envelope plaintext is the UTF-8 bytes of `chosen_option_id`. Sealing follows OC Lock §4.2 verbatim except that:

- The synthetic recipient has no `binding_sig` (the reveal device is poll-local, not bound to a Bitcoin address). Voters' OC Lock implementations MUST accept this and skip the binding verification that would normally be required.
- The envelope `from.address` is the voter's address.

Conforming tallier implementations MUST accept envelopes sealed for this synthetic recipient.

### 6.3 Publishing the reveal

At or after `deadline`, the creator publishes the reveal as kind `30082`:

```
reveal_object := {
  "v": 0,
  "kind": "oc-vote/reveal",
  "poll_id": poll_id,
  "reveal_sk": "<32-byte hex X25519 secret>",
  "revealed_at": "<iso8601_utc>",
  "sig": {
    "alg": "bip322",
    "pubkey": creator_addr,
    "value": "<base64(BIP322(creator, reveal_id))>"
  }
}
reveal_id := SHA256(canonical_bytes(reveal_with_sig.value_set_to_""))
```

```
event.kind    = 30082
event.tags    = [
  ["d",       "oc-vote:reveal:" || poll_id],
  ["t",       poll_id],
  ["t",       "oc-vote-reveal"],
  ["poll_id", poll_id]
]
event.content = canonical_bytes(reveal_object)   // the reveal as JSON; SHOULD be these bytes (§3.4)
```

### 6.4 Unsealing

Given a secret-mode ballot and the reveal_sk, the tallier:

1. Verifies the reveal (§10.3): its BIP-322 signature against the poll's `creator`, that `x25519_base(reveal_sk) == poll.reveal_pk`, and that the reveal is not premature. A reveal that fails any check is not a reveal, and the poll stays `awaiting reveal` (§6.6). A tallier that checks key holders judges the reveal's signature with the poll's (§10 item 10): both are the creator's, with no evidence, so they get one verdict.
2. Derives `device_sk = reveal_sk` and runs OC Lock §4.3 decryption on `ballot.secret.envelope` to recover the plaintext option id.
3. Recomputes `commit` per §4.4 and compares to `ballot.secret.commit`. Rejects on mismatch (`E_COMMIT_MISMATCH`).
4. Substitutes the decrypted option id into the ballot for tally purposes.

### 6.5 Discovering the ballots in a poll

Relays index **single-letter** tag names only (NIP-12), and tag filters are
exact-match — NIP-01 defines no prefix operator. A ballot's `d`-tag is
`oc-vote:ballot:<poll_id>:<voter>`, so `#d` can only fetch a ballot whose
voter you already know, and enumerating the voters is precisely what a tally
needs. The indexed `t` tag is therefore the only route:

```
REQ { "kinds": [30081], "#t": ["<poll_id 64-hex>"] }     // every ballot in the poll
REQ { "kinds": [30080], "#t": ["<poll_id 64-hex>"] }     // the poll
REQ { "kinds": [30082], "#t": ["<poll_id 64-hex>"] }     // the reveal
```

Because `t` is a shared namespace on these events — poll id, family marker,
and voter or creator address all use it — a tallier MUST confirm each matched
event against its content and MUST NOT trust the tag alone: accept a ballot
only if `content.poll_id` equals the poll being tallied, and de-duplicate by
`ballot_id`, keeping in an anchored poll one verified copy per distinct signature bytes
(§7.4), since each has its own anchor (§4.6). Before it de-duplicates or merges answers from different relays,
a tallier MUST verify each event under NIP-01 (its `id` is the SHA-256 of its
serialized fields, and its `sig` verifies for its `pubkey`) and each ballot's
own signature (§8 step 1), since `ballot_id` leaves `sig.value` out (§4.2); a
copy that fails is dropped and never replaces another relay's copy. Expect
several ballots per voter: each is its own Nostr event (§4.5), and the §8
tiebreak picks one.

A tally rests on the ballots it read, and `awaiting_reveal` on a reveal it
did not find. A tallier MAY treat its ballots as complete, or the reveal as
absent, only when at least the read floor of the relays it asked answered in
full, each read paged with `until` until a page came back shorter than the
`limit` asked, and none was cut off. The read floor is the number asked, less
the write quorum of 2 (§3.4), plus one, and never fewer than one: four of
five. When the ballot read falls short of that, a clock-dated poll gets no
count, only a report that the tallier could not read the poll, and an anchored
poll's tally is at most provisional (§4.6), never final, and says the read fell
short (a secret-mode anchored poll stays `awaiting_reveal`, §8). When the
reveal read falls short, the tallier reports that it could not read the poll,
never `awaiting_reveal`.

> **Errata (2026-09-02).** §3.4 / §3.6 / §6.3 previously specified only the
> multi-letter `poll_id` / `voter` / `creator` tags. A `#poll_id` filter
> matches nothing on a conforming relay, so ballot enumeration — and with it
> every tally — was impossible as specified, while §6.3 asserted that
> observers MAY enumerate ballots. `@orangecheck/vote-cli` and
> `vote.ochk.io/api/tally` both implemented the specified filter and returned
> zero ballots for every poll. The multi-letter tags are retained for
> readability; a verifier MUST NOT depend on them. No migration is required:
> a sweep of five relays on 2026-09-02 found zero kind-3008x events carrying
> an `oc-vote:` `d`-tag prefix.

### 6.6 Abandoned polls

If no valid reveal event exists for a secret-mode poll at tally time, the poll is **abandoned**. Clients MUST display the state as "awaiting reveal" and MUST NOT produce a tally. Observers MAY still enumerate the ballots (§6.5), which proves participation even if the choices are opaque.

## 7. Canonicalization

The canonical byte representation is required for computing all `*_id` values and for BIP-322 signing. Canonical form:

- UTF-8 JSON with keys sorted lexicographically at every level.
- No insignificant whitespace (no spaces after `:` or `,`, no leading / trailing whitespace).
- Arrays preserve insertion order. Within `poll.options[]`, implementations MUST preserve the order the creator chose.
- Numbers serialized with no fractional zeros and no exponents for integers within IEEE 754 double range.
- Strings: `\uXXXX` escapes only for control characters (U+0000–U+001F), `"` (U+0022), and `\` (U+005C). All other codepoints literal.
- Final byte is LF (`0x0a`).

`poll_id`, `ballot_id` and `reveal_id` (§3.2, §4.2, §6.3) hash these bytes with `sig.value` emptied, and `anchor_digest` (§7.4) hashes a ballot's with its signature in canonical text, the final LF included: each vector's `poll_canonical`, `ballot_canonicals` and `reveal_canonical` end in LF, and their SHA-256 is the id beside them (v01, v05). A signature signs the hex id (§8), so it covers the LF through the id.

A poll, ballot or reveal nests at most 32 levels of objects and arrays, the object itself being level 1. One nested deeper is malformed: a verifier MUST reject it, a tally MUST NOT count it, and a client MUST NOT treat it as a voter's standing ballot (vectors v17, v18).

Reference: [RFC 8785 JSON Canonicalization Scheme](https://www.rfc-editor.org/rfc/rfc8785) with the additional constraint on `options[]` order.

### 7.1 Computing `poll_id`

```
p := deep_copy(poll)
p.sig.value := ""
poll_id := hex(SHA256(canonical_bytes(p)))
```

### 7.2 Computing `ballot_id`

```
b := deep_copy(ballot)
b.sig.value := ""
ballot_id := hex(SHA256(canonical_bytes(b)))
```

### 7.3 Computing UTXO age

```
age_days(u, H) := max(0, floor((H - u.confirmed_height) * 600 / 86400))
```

`600 / 86400` is the average number of days per block assuming 10-minute blocks. Implementations MAY substitute block-timestamp-based ages in future versions but v0 uses the block-count approximation for reproducibility. Two implementations given the same `(H, u.confirmed_height)` MUST produce the same `age_days`.

### 7.4 Computing `anchor_digest`

```
sig_bytes(b)     := the bytes a verifier decodes from b.sig.value
canonical_sig(b) := base64(sig_bytes(b))     // RFC 4648 §4: standard alphabet, padded, no whitespace, no prefix
anchor_digest(b) := hex(SHA256(canonical_bytes(b with sig.value := canonical_sig(b))))
```

A verifier decodes `sig.value` as follows. It takes `smp` as BIP-322's prefix
only when they are the value's first three characters, in lower case, before
any whitespace is dropped, and drops them; after a leading space, `smp` is
part of the base64 text. It ignores whitespace (each character ECMAScript's
`\s` matches) and reads either RFC 4648 alphabet (§4 or §5, mixed included).
Once whitespace is dropped, a run of `=` at the end is padding, of any length
or missing, and `=` anywhere else does not decode. It ignores the unused bits
of the last character. A tallier MUST decode `sig.value` this way,
and a copy that does not decode does not verify. The reference verifier,
`@orangecheck/bip322`, decodes this way, and its `canonicalSignature`, in
1.3.0 and later, gives `canonical_sig`. Every base64 text of one signature
therefore has one `anchor_digest`, and the digest of a copy whose `sig.value`
is already canonical text is the SHA-256 of its canonical bytes as they stand.

`anchor_digest` is computed from the parsed ballot (§3.4), never from an event's
content bytes, and only for a copy whose signature verified (§4.6). It is not an
id: copies of one ballot share `ballot_id`, and copies whose signature bytes
differ have different `anchor_digest`s.

## 8. Tally algorithm

```
function tally(poll, ballots[], utxos_at: (addr, H) -> UTXOSet | unread(reason), reveal_sk: optional,
               tip_height, close_height, anchor_of: (anchor_digest) -> height | none):
  # reveal_sk comes from a reveal accepted under §10.3, else None.
  # close_height (H_close, none while unknown) and anchor_of are for an anchored poll only (§4.6).
  # anchor_of(d) is the lowest anchor the tallier verified among stamps whose content.hash is "sha256:" || d.
  # 1. Drop unsignable / untrusted ballots
  if not verify_bip322(poll.creator, poll_id(poll), poll.sig.value):
    reject(E_BAD_SIG)             # §10.1
  if not is_iso8601_utc(poll.deadline): reject(E_WRONG_POLL)   # §3.3
  anchored = instant(poll.deadline) >= instant("2026-11-15T00:00:00Z")   # §4.6
  final = not anchored or (close_height is not none and tip_height >= close_height + G + 6)
  head = { "basis": anchored ? "anchored" : "voter_clocks" }
  if anchored: head.close_height = close_height          # null while none
  # key_holder(addr, evidence): OC Attest KEY-HOLDER.md §8's verdict for a signature by addr that
  # verified: "accept", "refuse" or "unread" (§10 item 10). A tallier that does not check key
  # holders takes "accept" for every signature.
  creator_kh = key_holder(poll.creator, {})              # a poll carries no anchor
  if creator_kh == "refuse": reject(E_KEY_HOLDER_REFUSED)
  if creator_kh == "unread": return head + { "state": "unread", "poll": "key_holder_unread" }
  anchor_height = {}   # ballot_id -> the lowest anchor over a copy that passed the checks below
  in_time(b) = anchor_height.get(ballot_id(b)) is not none and
               (close_height is none or anchor_height[ballot_id(b)] <= close_height + G)
  checked = []
  for b in ballots:
    if b.poll_id != poll.poll_id: continue
    if not is_mainnet(b.voter): continue      # §4.3
    if not is_iso8601_utc(b.created_at): continue              # §0, §4.3
    if instant(b.created_at) > instant(poll.deadline): continue
    if not verify_bip322(b.voter, ballot_id(b), b.sig.value): continue
    if poll.mode == "secret":
      if b.secret == null: continue
    else:
      if b.option == null: continue
      if b.option != "withdraw" and b.option not in [o.id for o in poll.options]: continue
    checked.append(b)
    if anchored:                              # each copy by its own digest (§4.6, §7.4)
      anchor_height[ballot_id(b)] = lowest(anchor_height.get(ballot_id(b)), anchor_of(anchor_digest(b)))

  # 1a. The key holder of each ballot, judged once its anchor is known (§10 item 10)
  kh = {}   # ballot_id -> "accept" | "refuse" | "unread"
  for b in checked:
    i = ballot_id(b)
    if i not in kh:
      at = anchor_height.get(i) if anchored else none
      kh[i] = key_holder(b.voter, {} if at is none else { "anchoredAt": at })
  checked = [b for b in checked if kh[ballot_id(b)] != "refuse"]
  valid = [b for b in checked if not (anchored and final and not in_time(b))]   # E_NOT_ANCHORED
  pending = [b for b in valid if kh[ballot_id(b)] == "unread"]
  valid = [b for b in valid if kh[ballot_id(b)] == "accept"]

  # 2. De-duplicate per voter
  per_voter = {}
  for b in valid:
    k = b.voter
    if k not in per_voter:
      per_voter[k] = b
    else:
      per_voter[k] = choose_by_tiebreak(per_voter[k], b, poll.tiebreak, anchored)
  option_of = { voter: b.option for voter, b in per_voter }

  # 2a. What a voter's pending ballots could change (§10 item 11): the ballots that could stand
  # for it once they are read, its standing ballot (none when it has none) and each pending
  # ballot the tiebreak picks over that one.
  could = {}
  for b in pending:
    s = per_voter.get(b.voter)
    if s is none or choose_by_tiebreak(s, b, poll.tiebreak, anchored) is b:
      could.setdefault(b.voter, [s]).append(b)

  # 3. Reveal if secret-mode
  if poll.mode == "secret":
    if reveal_sk is None:
      return head + { "state": "awaiting_reveal" }
    for voter, b in per_voter:     # the de-duplicated ballot, never another
      try:
        option = unseal_and_verify_commit(b.secret, reveal_sk, voter, poll.poll_id)
        if option != "withdraw" and option not in [o.id for o in poll.options]:
          raise E_UNKNOWN_OPTION
        option_of[voter] = option
      except:
        del per_voter[voter]   # E_COMMIT_MISMATCH / E_UNKNOWN_OPTION

  # outcome(c): what ballot c gives its voter if it stands. none for no ballot or "withdraw";
  # else its option: for a voter's standing ballot option_of[voter], none once step 3 removed
  # it; for a pending ballot in secret mode, what unseal_and_verify_commit gives it, none if
  # that fails.
  # A voter all of whose candidates give the same outcome counts by its standing ballot, as before.
  P = { v: { outcome(c) for c in cs } for v, cs in could }
  could = { v: cs for v, cs in could if len(P[v]) > 1 }
  for v in could: per_voter.pop(v, none)    # counted only once its pending ballots are read

  # 4. Compute snapshot block
  H = resolve_snapshot(poll.snapshot_block, poll.deadline)
  if H is none or tip_height - H + 1 < 6:
    return head + { "state": "deferred", "code": "E_REORG" }   # §10.5

  # 5. Sum weights per option
  tallies = { o.id: 0 for o in poll.options }
  turnout = { "voters": 0, "weight": 0 }
  unread = []
  for voter, b in per_voter:
    option = option_of[voter]
    if option == "withdraw": continue
    if option not in tallies: continue
    U = utxos_at(voter, H)
    if U is unread:                      # the chain did not give the voter's coins
      unread.append({ "voter": voter, "reason": U.reason })
      continue
    w = weight_for_mode(poll.weight_mode, poll.weight_params, poll.min_sats, poll.min_days, U, H)
    if w == 0: continue
    tallies[option] += w
    turnout.voters += 1
    turnout.weight += w

  w_of = {}
  for voter in could:                    # a voter whose option its pending ballots could change
    U = utxos_at(voter, H)
    if U is unread:
      unread.append({ "voter": voter, "reason": U.reason })
      continue
    w_of[voter] = weight_for_mode(poll.weight_mode, poll.weight_params, poll.min_sats, poll.min_days, U, H)

  if unread:                             # no count while a counted voter is unread
    return head + { "state": "unread", "snapshot_block": H, "unread": sorted(unread, by voter) }

  # 5a. A result that holds for every subset of the pending ballots (§10 item 11)
  pending_unread = sorted([{ "voter": v, "reason": "key_holder_unread" } for v in could], by voter)
  if could:
    reach(o) = tallies[o] + sum(w_of[v] for v in could if o in P[v])
    if not any(all(tallies[L] > reach(R) for R in tallies if R != L) for L in tallies):
      return head + { "state": "unread", "snapshot_block": H, "unread": pending_unread }

  result = head + {
    "state": final ? "tallied" : "provisional",
    "snapshot_block": H,
    "turnout": turnout,
    "tallies": tallies,
    "counted": sorted([ballot_id(b) for voter, b in per_voter])
  }
  if could: result.unread = pending_unread   # beside the result, never in its figures
  if not final:
    result.unanchored = count([b for voter, b in per_voter if not in_time(b)])
  return result
```

`basis` says what decided whether a ballot was in time: `"anchored"` for an
anchored poll (§4.6), `"voter_clocks"` for a clock-dated poll, whose ballots are
dated by the voters' own clocks. Every result carries it, `awaiting_reveal` and
`deferred` included, and every result for an anchored poll also carries
`close_height` (`null` while `H_close` is `none`). A client MUST show a
`"voter_clocks"` tally as dated by the voters, and a `"provisional"` tally as
not yet final. A secret-mode anchored poll is never provisional: its reveal is
accepted only once the tally can be final (§10.3), so until then it is
`awaiting_reveal`.

`counted` lists the `ballot_id` of the ballot that stood for each voter after
step 3, withdrawals and ballots that weigh zero included, as lowercase hex in
ascending order.
`unanchored`, in a provisional tally, is how many of those have no anchor at or
below `H_close + G` yet (no anchor at all while `H_close` is `none`).

A tallier that checks key holders (§10 item 10) sets a ballot whose voter's
key holder it could not read aside as **pending**: never dropped and never
counted. A voter whose pending ballots could change its option is left out of
`turnout`, `tallies` and `counted`; one whose pending ballots cannot counts by
its standing ballot, as before. When the leading option holds whichever of the
pending ballots are read (step 5a), the result keeps its state and lists those
voters under `unread`, each with the reason `key_holder_unread`, beside
`tallies` that are then the settled figures, not final counts: a client MUST NOT
show them as final counts. Otherwise the state is `"unread"`, with the same
list. A tally with no pending ballot that could change a voter's option has no
`unread` field, as before 0.4.0. A poll whose creator's key holder could not be
read is `"unread"` with `"poll": "key_holder_unread"` and no count.

A tally also rests on the coins it read. When `utxos_at` could not read a counted
voter's coins at `H`, that voter is **unread**: never weighed zero, never
counted, and never dropped. A tally with an unread voter has no count, as a
ballot read that fell short has none (§6.5). Its state is `"unread"`, and it
lists each unread voter once, in ascending order of `voter`, with one of these
reasons:

- `chain_unread`: no chain source answered (a rate limit, a server error, a
  timeout). Tallying again later may succeed.
- `utxo_cap_unread`: the source holds that the address has more unspent
  outputs than it lists. Tallying again from the same source does not help,
  and anyone can push an address there by sending it outputs, so a tallier
  SHOULD read such an address from a source that lists it.
- `provider_refused_unread`: the source refused the lookup.
- `key_holder_unread`: a tallier that checks key holders could not read the
  voter's (§10 item 11), and the ballots it set aside could change the result.
  Tallying again later may succeed.

A coin set that was read and leaves the voter below `min_sats` or `min_days`
weighs zero (`E_BELOW_THRESHOLD`), which is a reading, not an unread voter. A
client MUST show an `"unread"` tally as one that could not be completed,
never as a result or a partial count. A tallier MUST NOT keep an unread
answer: the next tally reads the chain again.

A tally covers the ballots its tallier found. A ballot found later counts in a
later tally under the same rules. A client that shows an earlier tally SHOULD
show such a ballot apart from it, as surfaced after that tally, and MUST NOT
fold it into that tally's figures. `counted` records what one tally saw; it
never excludes a ballot from another tally, whoever publishes it.

The plaintext for a voter MUST come from unsealing that voter's entry in
`per_voter` — the ballot that passed step 1 and won step 2. A tallier MUST
NOT unseal ballots before steps 1–2 and look the result up by voter, because
a ballot that fails step 1 can name the same voter. Option ids are compared
as plain strings; an implementation MUST NOT let an option id resolve to an
inherited property of a map or object (for example `__proto__` or
`constructor`).

When a relay returns several kind-30080 or kind-30082 events for one `d`
tag, the poll is an event whose parsed content recomputes to the requested
`poll_id` (§3.2, §3.4) and whose `sig` verifies (§10.1), and the reveal is
one that satisfies §6.4 and §10.3. Event recency is not a selection rule:
anyone can publish under any `d` tag with any `created_at`.

`lowest(x, y)` is the lesser height of the two, ignoring `none`, and `none` when
both are. A ballot's anchor height comes only from copies that passed step 1, so
a stamp over a copy whose signature fails never anchors it (§4.6).

`choose_by_tiebreak(a, b, t, anchored)` orders a voter's ballots by the key
`(anchor_height, instant(created_at), ballot_id)` in an anchored poll, and by
`(instant(created_at), ballot_id)` in a clock-dated one. In a provisional tally
an unanchored ballot's `anchor_height` sorts after every height.
- If `t == "latest"`: pick the ballot with the greater key.
- If `t == "first"`: pick the ballot with the lesser key.

In an anchored poll the block that anchored a ballot outranks its `created_at`:
under `first`, a ballot dated earlier but anchored later does not displace the
one anchored first.

Two conforming implementations running the same tally on the same inputs MUST produce byte-identical output when serialized canonically.

## 9. Error codes

| Code | Meaning |
|---|---|
| `E_BAD_SIG` | A BIP-322 signature did not verify. |
| `E_WRONG_POLL` | Ballot's `poll_id` does not match the poll being tallied. |
| `E_PAST_DEADLINE` | Ballot `created_at` is after `poll.deadline`. |
| `E_UNKNOWN_OPTION` | Ballot references an option id not in the poll. |
| `E_COMMIT_MISMATCH` | Revealed option does not match ballot's `secret.commit`. |
| `E_BELOW_THRESHOLD` | Voter's qualifying sats/days below `min_sats`/`min_days`. Contributes zero weight (not an error per se — a status). |
| `E_NO_REVEAL` | Secret-mode poll past deadline with no reveal event — state is `awaiting_reveal`. |
| `E_NOT_ANCHORED` | A ballot in an anchored poll has no anchor at or below `H_close + G` (§4.6). It is dropped from a final tally. |
| `E_REORG` | Snapshot block is not yet known or has fewer than 6 confirmations at tally time. The tally is deferred (§8). |
| `E_UNSUPPORTED_MODE` | Client does not implement `poll.weight_mode`. |
| `E_KEY_HOLDER_REFUSED` _(0.4.0)_ | OC Attest KEY-HOLDER.md §8 refuses the poll's signature for `creator` (§10 item 10). The poll is rejected. A refused ballot is dropped without a code, as one whose signature fails. |

A counted voter whose coins could not be read is not an error: the tally's state
is `unread` (§8), with a reason per voter, as `deferred` carries `E_REORG`. Nor is
a key holder that could not be read (§10 items 10 and 11).

## 10. Security-relevant requirements

Normative compliance conditions for correctness:

1. **Verify every signature.** A ballot whose `sig.value` fails BIP-322 verification against `voter` MUST be dropped. A poll MUST be rejected only when no copy of it verifies against `creator`: copies of a poll or a reveal can share an id while differing in `sig.value` (§3.2, §6.3), so a reader MUST consider each copy and use one that verifies, dropping a copy that fails.
2. **Verify `ballot_id` before signing.** The signer MUST compute `ballot_id` from the canonical serialization and confirm byte-equality with the input to BIP-322 before producing `sig.value`.
3. **Reject premature and mismatched reveals.** For an anchored poll (§4.6), a tallier MUST NOT accept a reveal until its chain tip is at least `H_close + G + 6`, and never while `H_close` is `none`. For a clock-dated poll, it MUST NOT accept one while its own clock reads before the poll's `deadline`. The reveal's `revealed_at` is the creator's statement and decides neither. A tallier MUST also reject a reveal whose `reveal_sk` is not the X25519 secret key for the poll's `reveal_pk` (SECURITY Scenario 13).
4. **Reject polls past deadline.** Clients MUST NOT accept ballots for a poll whose `deadline` has passed at publication time.
5. **Refuse double-tally without reorg protection.** Tallies MUST be deferred if the snapshot block is not yet known or has fewer than 6 confirmations at tally time.
6. **Canonicalize identically.** Two conforming implementations MUST produce byte-identical canonical bytes for the same object.
7. **Never reveal partial tallies of a secret-mode poll.** Clients MUST NOT decrypt or surface individual ballot choices before a valid reveal event exists.
8. **Count only anchored ballots in a final tally of an anchored poll.** A final tally counts a ballot only if an anchor over the signed bytes of a copy whose signature verifies, verified by the tallier against Bitcoin block headers, is at or below `H_close + G` (a stamp over a `ballot_id` gives no anchor), and is produced only once the chain tip is at least `H_close + G + 6` (§4.6). Before that a tally is labelled provisional.
9. **Read an agent's ballot from the ballot.** A verifier that accepts a ballot cast by an OC Agent under a `vote:cast` delegation MUST take `poll_id` from the ballot it verifies, and `choice` from the ballot or, for a secret ballot, from its reveal, never from the agent action's `scope_exercised`, and MUST refuse the ballot unless those values meet the delegation's `vote:cast` grant (oc-agent-protocol SPEC §8.3 step 12a).
10. **Apply the key-holder rule (optional, 0.4.0).** A tallier MAY judge signatures under OC Attest [KEY-HOLDER.md](https://github.com/orangecheck/oc-attest-protocol/blob/main/KEY-HOLDER.md) 1.0 §8, the rule for an address whose identity key orangecheck may hold: the poll's for `creator` with no evidence, which covers the reveal, signed by the same address (§6.4); and each ballot's for `voter`, with `anchoredAt` its `anchor_height` in an anchored poll (§4.6), or no evidence when it has none or the poll is clock-dated. It reads each address's key-holder records (KEY-HOLDER §9) from the relays it reads the poll's events from, to the read floor of KEY-HOLDER §7, not §6.5's: key records carry a write quorum of their own (KEY-HOLDER §9). A ballot KEY-HOLDER §8 refuses MUST be dropped, and a poll it refuses MUST be rejected (`E_KEY_HOLDER_REFUSED`). A poll whose creator's key holder could not be read has no count (§8). A ballot whose voter's key holder could not be read is pending: never dropped and never counted (item 11). A tallier that skips the step MUST NOT report key holders as checked. From 1.0.0 the step is a MUST.
11. **Name a result only if every pending ballot leaves it standing.** A tally whose pending ballots (item 10) could change a voter's option names a result only if it holds for every subset of them. One ballot stands per voter, so the subsets are taken per voter: a voter's pending ballots can give it only the outcomes in `P(v)` (§8, steps 2a and 3), its standing ballot's and that of each pending ballot the tiebreak picks over it, "no ballot" and `withdraw` counting as one. A voter with one outcome in `P(v)` counts by its standing ballot. Under plurality, the leading option `L` holds when, for every rival `R`, `L`'s settled weight exceeds `R`'s settled weight plus the weight of every pending voter that can give `R` (§8 step 5a), the worst subset for `L` against `R`. A possible tie does not hold: Vote has no rule for a tie between options. The pending voters are listed under `unread` beside the result and never folded into its figures. Any other tally method names a result only if it is the same for every subset of the pending ballots. A voter whose coins could not be read still holds the whole tally at `unread` (§8).

See [`SECURITY.md`](./SECURITY.md) for threat model, caveats, and reporting channel.

## 11. Weight-mode registry

`weight_mode` values outside the v0 canonical set (§5) are considered extensions. Extension names MUST match `[a-z][a-z0-9_]{0,31}` and SHOULD be prefixed with an organization tag (`acme_sqrt`, `btcpf_v1`). A registry of well-known extensions lives at `registry/weight-modes.json` in this repository; adding a mode is a PR.

Clients MUST reject polls whose `weight_mode` they do not support with error `E_UNSUPPORTED_MODE`. Partial support is not permitted (a client either fully implements a weight mode or not).

## 12. Versioning

`v` is an integer. Future incompatible changes increment it. Clients MUST reject polls and ballots whose `v` they do not support. Minor additions (new weight modes via registry, new optional fields in `notes`) are backward-compatible within a major version.

## 13. Future work (non-normative)

These are explicitly NOT in v0:

- **Threshold reveal.** Replace the creator-held reveal with an (n, t) threshold secret-sharing across trustees, or with a drand / tlock-based time-lock so no party holds the reveal_sk.
- **Homomorphic tally.** Ballots as ElGamal ciphertexts with zero-knowledge proofs of well-formedness; a tallier aggregates ciphertexts without decrypting individual ballots. Produces receipt-freeness.
- **Delegation.** A separate signed "delegation attestation" (`oc-vote/delegate`) that transfers a voter's weight to another address for the duration of a poll.
- **Quadratic weight mode.** Canonical `sqrt(sats)` or `sqrt(sats * days)` mode with clear rounding rules.
- **Cross-asset weight.** Combine Bitcoin UTXO weight with Lightning channel capacity, Liquid L-BTC holdings, or timelocked covenants. Requires a canonical cross-asset weight formula.
- **Off-chain weight proofs.** Provers that attest to historic UTXO state without requiring the tallier to run a full node (e.g., `utreexo` accumulators).

## 14. IANA / external identifiers

- Nostr event kinds:
  - **30080** — poll (addressable, general replaceable range)
  - **30081** — ballot (addressable; each ballot event has its own key, so relays keep a voter's earlier ballots and the §8 tiebreak decides, §4.5)
  - **30082** — reveal (addressable, one per poll)
- `d`-tag namespaces claimed by this spec: `oc-vote:poll:*`, `oc-vote:ballot:*`, `oc-vote:reveal:*`
- File extensions: none claimed (poll / ballot / reveal objects are JSON transported via Nostr or URL fragments)
- MIME types: `application/vnd.oc-vote.poll+json`, `application/vnd.oc-vote.ballot+json`, `application/vnd.oc-vote.reveal+json` (self-allocated; not IANA-registered)

## 15. Compliance checklist

A client is OC Vote v0 compliant if and only if:

- [ ] Canonicalizes objects per §7 and produces identical `poll_id` / `ballot_id` / `reveal_id` across implementations
- [ ] Verifies `creator` BIP-322 signature on every poll before processing
- [ ] Verifies `voter` BIP-322 signature on every ballot before counting
- [ ] Implements `one_per_address`, `sats`, and `sats_days` weight modes per §5
- [ ] Enforces `min_sats` / `min_days` thresholds
- [ ] Correctly de-duplicates per voter per §8 tiebreak rules
- [ ] Defers tally while the snapshot block is unknown or has < 6 confirmations
- [ ] In an anchored poll, verifies ballot anchors against block headers, counts only ballots anchored at or below `H_close + G` in a final tally, and labels a tally provisional until the tip reaches `H_close + G + 6` (§4.6)
- [ ] In an anchored poll, keeps every stamp over each copy of a ballot from every relay, checks each rebuilt stamp's `content.hash` against the `anchor_digest` of a copy whose signature verified, with its signature in canonical text (§7.4), never against `ballot_id`, takes the lowest anchor it verified, and produces no final tally while any anchor cannot be checked (§4.6)
- [ ] Labels a clock-dated tally as dated by the voters' own clocks, and reports `basis` on every result (§8)
- [ ] Lists the ballots a tally counted, and shows a ballot found after a tally apart from it (§8)
- [ ] Refuses to reveal or display partial secret-mode tallies before a valid reveal event
- [ ] Verifies `secret.commit` matches the revealed option at tally time
- [ ] When it checks key holders, rejects a poll and drops a ballot that OC Attest KEY-HOLDER.md §8 refuses, judging a ballot with its anchor in an anchored poll, and names a result over pending ballots only when every subset of them leaves it standing (§10 items 10–11)
- [ ] Produces test-vector-identical output for the fixtures in [`test-vectors/`](./test-vectors/)
- [ ] Emits error codes per §9

## 16. Acknowledgements

OC Vote stands on the design rules established by [OrangeCheck](https://github.com/orangecheck/oc-web/blob/main/docs/oc-protocol/VISION.md) and the encoding conventions of [OC Lock](https://github.com/orangecheck/oc-lock-protocol/blob/main/SPEC.md). The framing of Bitcoin weight as the load-bearing sybil filter extends the OrangeCheck family's view of Bitcoin as a sovereignty substrate. See [`WHY.md`](./WHY.md) for the design rationale.

---

End of specification.

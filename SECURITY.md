# Security Policy

## Reporting a vulnerability

Email **security@ochk.io** with:

- A clear description of the issue and the affected component.
- Reproduction steps (proof-of-concept preferred; a minimal canonical object + signature set is fine).
- Your assessment of impact: what can an attacker do, under what assumptions?
- Whether you want credit when we publish the fix.

We aim to reply to every report within 30 days. We can't promise a time to a fix yet. Do not file public GitHub issues for suspected vulnerabilities.

## Scope

This document covers the **OC Vote v0 protocol specification** in this repository. The reference TypeScript implementation lives in [`orangecheck/oc-packages`](https://github.com/orangecheck/oc-packages); report issues in it to `security@ochk.io` too. The hosted reference web client at [vote.ochk.io](https://vote.ochk.io) is closed-source; report web-client security issues via `security@ochk.io`.

## Threat model

### What OC Vote protects

- **Authenticity of every poll.** The creator's BIP-322 signature binds `poll_id` to their Bitcoin address. Forged polls require the creator's private key.
- **Authenticity of every ballot.** The voter's BIP-322 signature binds `ballot_id` to their Bitcoin address. Forged ballots require the voter's private key.
- **Tamper-evidence of every object.** `poll_id`, `ballot_id`, and `reveal_id` are SHA-256 commitments to canonical bytes with `sig.value` emptied (SPEC §3.2, §4.2, §6.3). Changing any other field changes the id and invalidates the signature.
- **Deterministic tallies.** Two conforming implementations produce byte-identical tally output given the same inputs. Disputes are resolvable by re-running the function.
- **Bot resistance.** The weight function (`sats`, `sats_days`) prices in opportunity cost. The threshold filters (`min_sats`, `min_days`) admit only voters with credible stake.
- **Commitment binding in secret mode.** The `secret.commit` field binds the ballot id to the hashed plaintext option; a voter cannot sign one ballot and claim a different option at reveal.

### What OC Vote does NOT protect

- **Receipt-freeness / coercion resistance.** After reveal in secret mode, each voter's choice is publicly linkable to their Bitcoin address. A coercer can demand proof of vote. Full receipt-freeness requires a homomorphic scheme (see `WHY.md` H7 and `SPEC.md` §13 "Future work").
- **Secret-ballot privacy against the poll creator.** The creator holds `reveal_sk` in v0. They can decrypt ballots before deadline. They cannot publish an early tally without revealing the key (an observable action), but they can privately know the state. Use threshold reveal (future) if this is unacceptable.
- **Denial-of-service by non-reveal.** If the creator of a secret-mode poll refuses to publish the reveal event, the poll is permanently abandoned. Participation is still provable; the tally is not. Communities should choose the creator of a secret-mode poll accordingly.
- **Sender anonymity.** Every ballot is plaintext-signed by a Bitcoin address; the address is public. Pseudonymity requires voting from a fresh address, which typically has no stake and so passes no threshold.
- **Metadata privacy.** Poll questions, option labels, creator addresses, voter addresses, deadlines, and snapshot blocks are all plaintext. If any of these are sensitive, do not publish the poll.
- **Censorship-resistance of Nostr relays.** A hostile relay set can refuse to store or serve specific polls or ballots. Mitigation: multi-relay publication, self-hosted relays, or out-of-band transport (the objects are self-contained JSON).
- **A ballot cast just after the deadline, in an anchored poll's grace window.** `median_time_past` trails the clock by about six blocks, so a ballot dated at or before `deadline` but cast after it can still be anchored at or below `H_close + G` (`G` = 36) and count (`SPEC.md` §4.6). In a public poll that voter can first see more of the running tally. The trade is deliberate: an honest ballot cast just before the deadline still anchors in time.
- **A tally held back by a key holder it could not read.** A tallier that checks key holders (SPEC §10 items 10–11) names no result while a voter whose key holder it could not read could still change it. Anyone who floods one voter's key-holder records on the relays a tallier reads, or a voter flooding its own after the close, can hold a close poll's tally at `unread` that way. It holds the result back and cannot change it, and a tallier that does not check key holders tallies as before.
- **Claim to replace legal voting.** OC Vote is a cryptographic signal for voluntary coordination. It makes no claim to sovereign-election properties (accessibility, audit under adversarial oversight, legal identity binding, etc.).

### Assumptions the protocol makes

- **Bitcoin's security model holds.** ECDSA / Schnorr over secp256k1 remains unforgeable at current parameter sizes. A deep reorg at the snapshot block would invalidate a tally; the protocol requires ≥ 6 confirmations before tallying.
- **BIP-322 is implemented correctly** by both signing and verifying clients. Pin verifiers to versions known to handle P2WPKH, P2SH-P2WPKH, P2TR and P2PKH; test vectors v19–v22 carry one real signature for each. `@orangecheck/bip322`, the verifier the reference packages use, checks P2TR on the key path only and does not check P2WSH.
- **Voters' wallets isolate signing keys.** BIP-322 exposes only a signed message, not the private key. A compromised wallet compromises the voter, not the tally.
- **Randomness is strong.** `reveal_sk` is generated via `crypto.getRandomValues` / platform CSPRNG. Weak randomness on a secret-mode poll creator compromises the reveal key and, by extension, ballot secrecy.
- **OpenTimestamps calendars and anchorers are trusted for liveness only.** They can delay or withhold an anchor, never backdate one. A voter's own client, vote.ochk.io's convenience anchorer, or anyone else can anchor a ballot (`SPEC.md` §4.6).
- **Bitcoin full-node data is trustworthy or independently verifiable.** The tally depends on UTXO state at a specific block height. Taliers using third-party UTXO APIs inherit those APIs' trust. Self-hosting a node eliminates this.

## Normative compliance requirements

These are cryptographic correctness conditions that conforming implementations MUST satisfy. They are restated from [`SPEC.md`](./SPEC.md) §10 here for emphasis:

1. **Verify every BIP-322 signature** before trusting the object. Polls, ballots, and reveals all carry `sig.value` over `*_id`.
2. **Canonicalize deterministically** per §7 of the spec. Non-canonical serialization that happens to hash to the right value is not an excuse; two implementations MUST produce byte-identical bytes.
3. **Require ≥ 6 confirmations at snapshot block** before tallying. A tally computed against an unconfirmed or shallowly-confirmed block MAY be invalidated by a reorg; refuse to produce one.
4. **Never reveal or display partial tallies for a secret-mode poll** before a valid reveal event exists.
5. **Verify `secret.commit`** at reveal time. Silently accepting a revealed option that doesn't match the commitment allows a malicious reveal ceremony to rewrite history.
6. **Refuse polls whose `weight_mode` is unsupported.** Partial or fudged support is worse than rejection — it produces wrong tallies.
7. **Enforce `poll.deadline`.** Ballots with `created_at > deadline` MUST be discarded. In an anchored poll, a final tally counts only ballots whose signed bytes are anchored at or below `H_close + G`, verified against block headers (`SPEC.md` §4.6, §10.8). A stamp over a `ballot_id` anchors nothing.

## Known cryptographic caveats

- **Signature malleability.** Since `ballot_id` is bound into the signed message and is itself a hash of the canonical bytes, another form of a signature signs the same ballot and changes nothing in it. Another base64 text of a signature is not another form: `anchor_digest` hashes the decoded signature in canonical text (`SPEC.md` §7.4), so every re-encoding has one digest. What remains is these, read on the reference verifier, `@orangecheck/bip322`:
  - A BIP-322 simple signature from a P2WPKH or P2SH-P2WPKH address has no second form: it is held to strict DER, low S, `SIGHASH_ALL`, minimal CompactSizes and a witness that parses exactly.
  - A BIP-322 simple P2TR signature has none either. Schnorr signatures are non-malleable, and the 64-byte and 65-byte forms sign different sighashes, so neither is made from the other.
  - A legacy BIP-137 signature has up to eight forms that verify. The verifier takes one for a P2PKH address and also for a P2WPKH, P2SH-P2WPKH or P2TR address (it reads a 65-byte value as BIP-137), so a voter at any of these can sign in this form. It reads only the recovery id from the header byte, so four header bytes carry one signature, and each also verifies with S replaced by n − S and the recovery parity flipped.

  In an anchored poll each such form is another copy with its own `anchor_digest`, so a ballot has at most eight anchor lookups per signature. Each is made only after the signature it comes from, so it never anchors the ballot earlier (`SPEC.md` §4.6). Test vector v29 pins one.

  The same bytes can also verify in one text and fail in another: `smp` in front of a BIP-137 signature makes the verifier read it as a BIP-322 simple signature, and it fails. Anyone can publish that copy, so a tallier verifies each copy before it groups copies by their signature bytes (`SPEC.md` §4.6). Test vector v30 pins it.
- **No side-channel guarantees.** JavaScript crypto libraries (including `@noble/*`) make best-effort constant-time operations but run on a potentially hostile host. Secret-mode poll creators handling `reveal_sk` on a shared/corporate/untrusted machine are at risk.
- **Nonce randomness relies on the platform.** `crypto.getRandomValues` is backed by the OS CSPRNG. A broken embedded browser compromises the creator's reveal_sk entropy.
- **X25519 and secp256k1 are not post-quantum.** A PQ-capable adversary breaks both. No PQ layer in v0.

## Attack scenarios and their status

The following scenarios were considered during design. Each is either mitigated, accepted, or flagged as out-of-scope.

### Scenario 1: Whale buys a voter's private key off-chain and votes with it

**Mitigation:** None possible at the protocol layer. If a voter sells or leaks their private key, the key's holder is the voter. This is identical to every signature-based authentication system and to Bitcoin itself.

**In an anchored poll, a key acts as of when it is held** (`SPEC.md` §4.6). A ballot counts in a final tally only if a block at or below `H_close + G` anchors its signed bytes, so a signature made after that block never counts: a key that leaks after it cannot add, change or withdraw a ballot in that poll's final tally, however long the poll's tallies are re-run. What remains is a key held before then:

- **Under `tiebreak: latest`**, whoever holds the voter's key during the poll can replace the voter's ballot with one anchored later, at or below `H_close + G`.
- **Under `tiebreak: first`**, they can replace it only when the voter's own ballot is not anchored in a lower block than theirs. At the same height `created_at` decides, and the signer chooses it.
- **In a provisional tally**, an unanchored ballot sorts after every anchored one (`SPEC.md` §8), so under `latest` a fresh ballot stands for the voter until the tally is final.
- **A re-encoded signature** has the voter's own `anchor_digest` (`SPEC.md` §7.4). **A malleated one** is made from one already seen, so a stamp over it is never earlier than the voter's own signature (`SPEC.md` §4.6).

### Scenario 2: Creator rewrites a poll after ballots are cast

**Mitigated** by content addressing: `poll_id = SHA-256(canonical poll)`. Any change to a field the id covers produces a different `poll_id` and invalidates every ballot referencing the original.

### Scenario 3: Voter double-votes from the same address with different options

**Mitigated** by tiebreak rules in §8 of the spec. Per-voter de-dup applies `poll.tiebreak` (`latest` or `first`). Only one ballot per voter per poll contributes to the tally.

### Scenario 4: Sybil voter splits 1M sats across 10 addresses

**Partially mitigated.** In `sats` and `sats_days` modes, splitting does not inflate weight (`sum` is unchanged). In `one_per_address` mode, splitting IS an attack — which is why `one_per_address` requires a `min_sats` threshold high enough to price it out. Communities using `one_per_address` are on their own to set the bar correctly.

### Scenario 5: Tallier publishes a fraudulent tally

**Mitigated** by determinism. Any observer can re-run the tally. A fraudulent web UI is defeated by running `npx @orangecheck/vote tally <poll_id>` and comparing.

### Scenario 6: Nostr relay drops ballots it dislikes

**Partially mitigated** by multi-relay publication. A voter publishing to one relay is exposed to that relay's censorship. A client SHOULD publish to at least three diverse relays and keep publishing until two of the relays talliers ask serve back a copy that verifies (SPEC §3.4), which tolerates one hostile relay. The protocol supports any transport; Nostr is the default, not the only option.

### Scenario 7: Creator of a secret-mode poll peeks early

**Accepted as a v0 limitation.** The creator's address is on record; malicious publication of a leaked early tally is attributable. Cryptographic prevention requires threshold reveal (future work).

### Scenario 8: Creator of a secret-mode poll refuses to reveal

**Accepted as a v0 failure mode.** The poll is abandoned; no tally is produced. Clients MUST surface this state distinctly from "open" or "tallied." Communities who can't tolerate this risk should use public polls or wait for threshold reveal.

### Scenario 9: Reorg invalidates a tally

**Mitigated** by the ≥ 6 confirmation requirement on the snapshot block. Deeper reorgs would still invalidate; this is an inherited property of Bitcoin.

### Scenario 10: Voter's ballot is replayed in a different poll

**Mitigated** by `poll_id` being inside the canonical ballot message (and therefore inside the signed bytes). A ballot for poll A cannot be re-used for poll B without the voter's private key.

### Scenario 11: Two polls collide on `poll_id`

**Mitigated** by SHA-256 collision resistance. Not a realistic attack.

### Scenario 12: Voter publishes a ballot with `created_at` far in the future

**Mitigated** by the `deadline` cap. The tally discards a ballot with `created_at > deadline` (SPEC §4.3), and in an anchored poll the ballot's anchor decides whether it is in time (§4.6). Before the deadline, `created_at` only orders the voter's own ballots under the poll's tiebreak (§8). The Nostr event's `created_at` decides nothing (§4.5).

### Scenario 13: Dishonest reveal — creator publishes a `reveal_sk` that doesn't match `reveal_pk`

**Mitigated** by ECDH check: the tallier MUST verify `x25519_base(reveal_sk) == poll.reveal_pk` before using the key. A mismatched reveal is rejected as invalid.

### Scenario 14: Voter lies about their OC attestation via `attestation_id`

**Mitigated** by treating `attestation_id` as non-normative metadata. The authoritative check is always the UTXO snapshot.

## Dependency posture

The v0 reference implementation (in [`oc-packages`](https://github.com/orangecheck/oc-packages)) depends on a narrow set of audited libraries:

| Package | Purpose |
|---|---|
| `@noble/curves` | X25519, secp256k1 Schnorr |
| `@noble/hashes` | SHA-256, HKDF |
| `@noble/ciphers` | AES-256-GCM (for secret-mode ballots via OC Lock) |
| `@orangecheck/bip322` | BIP-322 verification (SPEC §3.3) |
| `@orangecheck/lock-core` | Envelope seal / unseal for secret-mode ballots |

BIP-322 verification's dependency chain currently includes the `elliptic` library (known low-severity timing channels, npm advisory 1112030). OC Vote inherits OC Lock's posture here: signature verification only, timing channels do not leak secrets, and we plan to migrate to a `@noble`-based BIP-322 verifier when available.

## Report a protocol-level concern

If you believe a clause of the specification itself is unsound (as opposed to a bug in an implementation), email security@ochk.io with subject line prefix `[protocol]`. Protocol-level concerns may trigger a spec revision; we version the spec strictly (§12).

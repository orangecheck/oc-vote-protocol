#!/usr/bin/env node
/**
 * Signature vector generator for OC Vote (v19-v24, v26-v30).
 *
 *   node test-vectors/generate-signatures.mjs
 *
 * One poll and one ballot per address type, both signed by the same disclosed
 * burn key, so a second implementation can check its BIP-322 wiring against
 * real signatures: P2PKH (legacy BIP-137 form), P2SH-P2WPKH, P2WPKH and P2TR
 * (BIP-322 simple form). v23 is v21 with one byte of the ballot's signature
 * flipped: the poll still verifies, and the ballot MUST be dropped. v24 is v21
 * with one byte of the poll's signature flipped: the ballot still verifies,
 * and the poll MUST be refused, so no tally is given.
 *
 * v26 and v27 sign an anchored poll and ballot (SPEC §4.6), with anchors keyed
 * by each copy's anchor_digest (§7.4). v26: a stamp over a copy whose signature
 * fails anchors nothing. v27: two copies the voter signed apart (P2TR, so the
 * signatures differ), and the lower anchor of the two counts. v28: one
 * signature in four other base64 texts, one anchor_digest for all four. v29: a
 * BIP-137 signature and a malleated form of it, each with its own digest. v30:
 * a BIP-137 signature published with the smp prefix, which fails, and bare,
 * which verifies, with one digest for both.
 *
 * The private keys below are published and never to be used for funds.
 * Anyone can spend what is sent to their addresses. They are the keys
 * oc-stamp-protocol's v10-v14 use; #1 and #2 are oc-attest-protocol's tv21
 * and tv22 keys.
 *
 * Dependencies (bip322-js 3, bitcoinjs-lib 6, ecpair 2,
 * @bitcoinerlab/secp256k1) come from a node_modules that has them: by default
 * oc-packages/wallet-adapter in a clone next to this repository, or the
 * directory in OC_SIGNER_NODE_MODULES. The anchored vectors' copies are
 * checked with the reference verifier, @orangecheck/bip322 1.2.0 or later,
 * from OC_VERIFIER_NODE_MODULES (by default the same directory). ECDSA
 * signing is RFC 6979 deterministic; a P2TR signature can differ on each run
 * and still verifies.
 */

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const MODULES =
    process.env.OC_SIGNER_NODE_MODULES ??
    join(HERE, '..', '..', 'oc-packages', 'wallet-adapter', 'node_modules');
const require = createRequire(join(MODULES, '_.js'));
const bip322 = require('bip322-js');
const reference = createRequire(join(process.env.OC_VERIFIER_NODE_MODULES ?? MODULES, '_.js'));
const verifier = reference('@orangecheck/bip322');
const verifierPackage = join(dirname(reference.resolve('@orangecheck/bip322')), '..', 'package.json');
const [major, minor] = JSON.parse(readFileSync(verifierPackage, 'utf8')).version.split('.').map(Number);
if (major < 1 || (major === 1 && minor < 2)) throw new Error('the anchored vectors need @orangecheck/bip322 1.2.0 or later');
const bitcoin = require('bitcoinjs-lib');
const ecc = require('@bitcoinerlab/secp256k1');
const { ECPairFactory } = require('ecpair');
bitcoin.initEccLib(ecc);
const ECPair = ECPairFactory(ecc);
const network = bitcoin.networks.bitcoin;

// Disclosed burn keys. Never send bitcoin to the addresses they derive.
const KEYS = {
    p2wpkh: '01'.repeat(32), // oc-attest-protocol key #1 (tv21)
    p2tr: '02'.repeat(32), // oc-attest-protocol key #2 (tv22)
    p2pkh: '03'.repeat(32),
    p2sh_p2wpkh: '04'.repeat(32),
};

function keyPair(hex) {
    return ECPair.fromPrivateKey(Buffer.from(hex, 'hex'), { network });
}

function addressOf(type, hex) {
    const pubkey = Buffer.from(keyPair(hex).publicKey);
    if (type === 'p2pkh') return bitcoin.payments.p2pkh({ pubkey, network }).address;
    if (type === 'p2wpkh') return bitcoin.payments.p2wpkh({ pubkey, network }).address;
    if (type === 'p2sh_p2wpkh')
        return bitcoin.payments.p2sh({ redeem: bitcoin.payments.p2wpkh({ pubkey, network }), network })
            .address;
    if (type === 'p2tr')
        return bitcoin.payments.p2tr({ internalPubkey: pubkey.subarray(1, 33), network }).address;
    throw new Error(`unknown address type ${type}`);
}

// SPEC §7: RFC 8785 with the trailing LF; scripts/validate-vectors.mjs holds the same.
function canonicalize(value) {
    if (value === null) return 'null';
    if (typeof value === 'boolean') return value ? 'true' : 'false';
    if (typeof value === 'number') return String(value);
    if (typeof value === 'string') return JSON.stringify(value);
    if (Array.isArray(value)) return '[' + value.map(canonicalize).join(',') + ']';
    const keys = Object.keys(value).sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalize(value[k])).join(',') + '}';
}

/** The canonical bytes with `sig.value` emptied, and their SHA-256 as hex (SPEC §3.2, §4.2). */
function idOf(obj) {
    const clone = structuredClone(obj);
    clone.sig.value = '';
    const canonical = canonicalize(clone) + '\n';
    return { canonical, id: createHash('sha256').update(canonical, 'utf8').digest('hex') };
}

/** SPEC §7.4 canonical_sig: the decoded signature as standard padded base64, no prefix. */
function canonicalSig(value) {
    const body = value.startsWith('smp') ? value.slice(3) : value;
    const clean = body.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
    if (!/^[A-Za-z0-9+/]*$/.test(clean) || clean.length % 4 === 1) throw new Error(`does not decode: ${value}`);
    return Buffer.from(clean, 'base64').toString('base64');
}

/** The SHA-256 of a ballot's canonical bytes with its signature in canonical text (SPEC §7.4). */
function anchorDigest(ballot) {
    const signed = { ...ballot, sig: { ...ballot.sig, value: canonicalSig(ballot.sig.value) } };
    return createHash('sha256').update(canonicalize(signed) + '\n', 'utf8').digest('hex');
}

/** v01's poll and ballot, with `address` as both the creator and the voter. */
function signedPair(type, pollFields = {}, ballotFields = {}) {
    const address = addressOf(type, KEYS[type]);
    const wif = keyPair(KEYS[type]).toWIF();
    const poll = {
        v: 0,
        kind: 'oc-vote/poll',
        creator: address,
        question: 'Do we ship?',
        options: [
            { id: 'yes', label: 'Ship it' },
            { id: 'no', label: 'Hold' },
        ],
        deadline: '2026-05-08T00:00:00Z',
        snapshot_block: 900000,
        weight_mode: 'sats',
        weight_params: null,
        min_sats: 100000,
        min_days: 30,
        mode: 'public',
        reveal_pk: null,
        tiebreak: 'latest',
        notes: null,
        created_at: '2026-04-22T12:00:00Z',
        sig: { alg: 'bip322', pubkey: address, value: '' },
        ...pollFields,
    };
    const p = idOf(poll);
    // SPEC §3.1 and §4.1: the wallet signs the 64-character hex id.
    poll.sig.value = bip322.Signer.sign(wif, address, p.id);
    const ballot = {
        v: 0,
        kind: 'oc-vote/ballot',
        poll_id: p.id,
        voter: address,
        option: 'yes',
        attestation_id: null,
        secret: null,
        created_at: '2026-04-23T09:15:00Z',
        sig: { alg: 'bip322', pubkey: address, value: '' },
        ...ballotFields,
    };
    const b = idOf(ballot);
    ballot.sig.value = bip322.Signer.sign(wif, address, b.id);
    for (const [what, id, sig] of [
        ['poll', p.id, poll.sig.value],
        ['ballot', b.id, ballot.sig.value],
    ]) {
        if (!bip322.Verifier.verifySignature(address, id, sig))
            throw new Error(`${type} ${what}: bip322-js does not verify its own signature`);
    }
    return { address, poll, ballot, p, b };
}

function vector({ description, type, format, pair, ballotOutcome, pollOutcome = { outcome: 'ACCEPT' } }) {
    const { address, poll, ballot, p, b } = pair;
    const counted = ballotOutcome.outcome === 'ACCEPT';
    // A refused poll is refused whole (SPEC §10.1): the tally names the error, not a result.
    const result =
        pollOutcome.outcome === 'ACCEPT'
            ? {
                  expected_result: {
                      state: 'tallied',
                      basis: 'voter_clocks',
                      snapshot_block: 900000,
                      turnout: counted ? { voters: 1, weight: 250000 } : { voters: 0, weight: 0 },
                      tallies: { yes: counted ? 250000 : 0, no: 0 },
                      counted: counted ? [b.id] : [],
                  },
              }
            : { expected_error: pollOutcome.error_code };
    return {
        description,
        inputs: { poll, ballots: [ballot] },
        expected: {
            poll_id: p.id,
            poll_canonical: p.canonical,
            ballot_ids: [b.id],
            ballot_canonicals: [b.canonical],
            tally_with_utxos: {
                utxo_snapshot: { [address]: [{ value: 250000, confirmed_height: 895000 }] },
                ...result,
            },
        },
        signature_check: {
            address_type: type,
            format,
            poll: { signed_message: p.id, expected: pollOutcome },
            ballot: { signed_message: b.id, expected: ballotOutcome },
        },
    };
}

const TYPES = [
    ['v19-sig-p2pkh.json', 'p2pkh', 'bip137', 'P2PKH, legacy BIP-137 signatures'],
    ['v20-sig-p2sh-p2wpkh.json', 'p2sh_p2wpkh', 'bip322-simple', 'P2SH-P2WPKH, BIP-322 simple signatures'],
    ['v21-sig-p2wpkh.json', 'p2wpkh', 'bip322-simple', 'P2WPKH, BIP-322 simple signatures'],
    ['v22-sig-p2tr.json', 'p2tr', 'bip322-simple', 'P2TR key path, BIP-322 simple signatures'],
];

const out = [];
for (const [file, type, format, what] of TYPES) {
    out.push({
        file,
        body: vector({
            description: `${what}: v01's poll and ballot, each signed over its hex id by one disclosed burn key; both MUST verify and the ballot counts`,
            type,
            format,
            pair: signedPair(type),
            ballotOutcome: { outcome: 'ACCEPT' },
        }),
    });
}

const v21 = out.find((o) => o.file === 'v21-sig-p2wpkh.json').body;

// v23: v21 with the middle byte of the ballot's signature flipped; length and base64 shape unchanged.
{
    const pair = structuredClone(signedPair('p2wpkh'));
    pair.poll = structuredClone(v21.inputs.poll);
    pair.ballot = structuredClone(v21.inputs.ballots[0]);
    const bytes = Buffer.from(pair.ballot.sig.value, 'base64');
    bytes[Math.floor(bytes.length / 2)] ^= 0x01;
    pair.ballot.sig.value = bytes.toString('base64');
    if (bip322.Verifier.verifySignature(pair.address, pair.b.id, pair.ballot.sig.value))
        throw new Error('v23: the flipped signature still verifies');
    out.push({
        file: 'v23-sig-tampered.json',
        body: vector({
            description:
                "v21 with one byte of the ballot's signature flipped: the poll verifies, the ballot MUST NOT (E_BAD_SIG) and is dropped from the tally",
            type: 'p2wpkh',
            format: 'bip322-simple',
            pair,
            ballotOutcome: { outcome: 'REJECT', error_code: 'E_BAD_SIG' },
        }),
    });
}

// v24: v21 with the middle byte of the poll's signature flipped; length and base64 shape unchanged.
{
    const pair = structuredClone(signedPair('p2wpkh'));
    pair.poll = structuredClone(v21.inputs.poll);
    pair.ballot = structuredClone(v21.inputs.ballots[0]);
    const bytes = Buffer.from(pair.poll.sig.value, 'base64');
    bytes[Math.floor(bytes.length / 2)] ^= 0x01;
    pair.poll.sig.value = bytes.toString('base64');
    if (bip322.Verifier.verifySignature(pair.address, pair.p.id, pair.poll.sig.value))
        throw new Error('v24: the flipped signature still verifies');
    out.push({
        file: 'v24-sig-poll-tampered.json',
        body: vector({
            description:
                "v21 with one byte of the poll's signature flipped: the ballot verifies, the poll MUST NOT (E_BAD_SIG), and the tally refuses the poll (SPEC §10.1)",
            type: 'p2wpkh',
            format: 'bip322-simple',
            pair,
            pollOutcome: { outcome: 'REJECT', error_code: 'E_BAD_SIG' },
            ballotOutcome: { outcome: 'ACCEPT' },
        }),
    });
}

// An anchored poll (deadline on or after 2026-11-15) whose final tally is read at tip H_close + G + 6.
const ANCHORED = { deadline: '2026-12-01T00:00:00Z', created_at: '2026-11-16T12:00:00Z' };
const CHAIN = { close_height: 925000, tip_height: 925042 };
const CAST = { created_at: '2026-11-20T09:15:00Z' };

/** An anchored vector over `ballots` (copies of one ballot), each copy checked against `outcomes`. */
function anchoredVector({ description, type, format = 'bip322-simple', pair, ballots, anchors, outcomes, counted }) {
    const { address, poll, p, b } = pair;
    ballots.forEach((copy, i) => {
        const ok = verifier.verifySignature(address, b.id, copy.sig.value);
        if (ok !== (outcomes[i].outcome === 'ACCEPT')) throw new Error(`${description}: copy ${i} verifies ${ok}`);
    });
    return {
        description,
        inputs: { poll, ballots, chain: CHAIN, anchors },
        expected: {
            poll_id: p.id,
            poll_canonical: p.canonical,
            ballot_ids: ballots.map(() => b.id),
            ballot_canonicals: ballots.map(() => b.canonical),
            anchor_digests: ballots.map(anchorDigest),
            tally_with_utxos: {
                utxo_snapshot: { [address]: [{ value: 250000, confirmed_height: 895000 }] },
                expected_result: {
                    state: 'tallied',
                    basis: 'anchored',
                    close_height: CHAIN.close_height,
                    snapshot_block: 900000,
                    turnout: counted ? { voters: 1, weight: 250000 } : { voters: 0, weight: 0 },
                    tallies: { yes: counted ? 250000 : 0, no: 0 },
                    counted: counted ? [b.id] : [],
                },
            },
        },
        signature_check: {
            address_type: type,
            format,
            poll: { signed_message: p.id, expected: { outcome: 'ACCEPT' } },
            ballots: ballots.map((_, i) => ({ signed_message: b.id, expected: outcomes[i] })),
        },
    };
}

// v26: the ballot, signed, and a copy with one byte of its signature flipped. The bad copy's stamp
// is in time and anchors nothing; the good copy's is one block late, so the ballot is dropped.
{
    const pair = signedPair('p2wpkh', ANCHORED, CAST);
    const bad = structuredClone(pair.ballot);
    const bytes = Buffer.from(bad.sig.value, 'base64');
    bytes[Math.floor(bytes.length / 2)] ^= 0x01;
    bad.sig.value = bytes.toString('base64');
    out.push({
        file: 'v26-anchor-over-bad-copy.json',
        body: anchoredVector({
            description:
                "anchored poll (SPEC §4.6): a copy of the ballot with one byte of its signature flipped is stamped in time, and the ballot itself one block after H_close + G. The bad copy fails verification (E_BAD_SIG), so its stamp anchors nothing, and the ballot is dropped from the final tally (E_NOT_ANCHORED)",
            type: 'p2wpkh',
            pair,
            ballots: [bad, pair.ballot],
            anchors: { [anchorDigest(bad)]: 924950, [anchorDigest(pair.ballot)]: 925037 },
            outcomes: [{ outcome: 'REJECT', error_code: 'E_BAD_SIG' }, { outcome: 'ACCEPT' }],
            counted: false,
        }),
    });
}

// v27: the voter signs the same ballot twice (P2TR: each signature takes fresh randomness). The first
// copy's stamp is in time, the second's late; the lower anchor over a verified copy counts. A tally
// that lets the last copy's anchor replace an earlier one drops the ballot.
{
    const pair = signedPair('p2tr', ANCHORED, CAST);
    const wif = keyPair(KEYS.p2tr).toWIF();
    const again = structuredClone(pair.ballot);
    again.sig.value = bip322.Signer.sign(wif, pair.address, pair.b.id);
    if (again.sig.value === pair.ballot.sig.value) throw new Error('v27: the second signature is the first');
    out.push({
        file: 'v27-anchor-over-another-copy.json',
        body: anchoredVector({
            description:
                "anchored poll (SPEC §4.6): two copies of one ballot, each signed by the voter, differ only in sig.value. The first copy is stamped in time, the second four blocks after H_close + G. Each copy is anchored by its own anchor_digest, the ballot takes the lower anchor, and it counts in the final tally. A tallier that lets the last copy's anchor replace an earlier one drops the ballot",
            type: 'p2tr',
            pair,
            ballots: [pair.ballot, again],
            anchors: { [anchorDigest(pair.ballot)]: 924990, [anchorDigest(again)]: 925040 },
            outcomes: [{ outcome: 'ACCEPT' }, { outcome: 'ACCEPT' }],
            counted: true,
        }),
    });
}

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const withSig = (ballot, value) => ({ ...structuredClone(ballot), sig: { ...ballot.sig, value } });

// v28: one P2WPKH signature in four other texts: with the smp prefix, URL-safe and unpadded, wrapped
// in whitespace, and with the unused bits of its last character set. Each decodes to the same bytes,
// so all four share one anchor_digest, and its stamp, in time, counts the ballot. The ballot's
// created_at is the first second from 08:00:00 whose signature ends in padding, so it has unused bits.
{
    let pair;
    for (let second = 0; !pair || !pair.ballot.sig.value.endsWith('='); second++) {
        if (second > 59) throw new Error('v28: no padded signature in a minute');
        const created_at = `2026-11-20T08:00:${String(second).padStart(2, '0')}Z`;
        pair = signedPair('p2wpkh', { ...ANCHORED, question: 'Do we ship the re-encoded ballot?' }, { created_at });
    }
    const sig = pair.ballot.sig.value;
    const last = sig.replace(/=+$/, '');
    const at = ALPHABET.indexOf(last.slice(-1));
    if (at & 1) throw new Error('v28: the last character already has its lowest bit set');
    const copies = [
        `smp${sig}`,
        sig.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
        `\n${sig.replace(/(.{4})/g, '$1 ').replace(/(.{40})/g, '$1\n')}\t`,
        `${last.slice(0, -1)}${ALPHABET[at | 1]}${sig.slice(last.length)}`,
    ].map((value) => withSig(pair.ballot, value));
    const digest = anchorDigest(pair.ballot);
    if (!copies.every((c) => anchorDigest(c) === digest)) throw new Error('v28: a copy has its own digest');
    out.push({
        file: 'v28-anchor-over-re-encoded-copies.json',
        body: anchoredVector({
            description:
                'anchored poll (SPEC §4.6, §7.4): one signature published in four base64 texts (smp-prefixed, URL-safe and unpadded, wrapped in whitespace, and with its unused trailing bits set). Each decodes to the same bytes, so all four have one anchor_digest, the SHA-256 of the ballot with the signature in standard padded base64. Its stamp is in time and the ballot counts. A tallier that hashes the text as published finds no anchor',
            type: 'p2wpkh',
            pair,
            ballots: copies,
            anchors: { [digest]: 924990 },
            outcomes: copies.map(() => ({ outcome: 'ACCEPT' })),
            counted: true,
        }),
    });
}

// v29: a legacy BIP-137 signature and a malleated form of it: another header byte for the same
// recovery id, S replaced by n - S and the recovery parity flipped. Both verify and their bytes differ,
// so each has its own anchor_digest. The signature as signed is stamped late, the malleated form in
// time; the lower anchor counts, since the malleated form can only be made from the signature.
{
    const pair = signedPair('p2pkh', { ...ANCHORED, question: 'Do we ship the malleated ballot?' }, CAST);
    const raw = Buffer.from(pair.ballot.sig.value, 'base64');
    const flag = raw[0] - 27;
    const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
    const s = BigInt(`0x${raw.subarray(33).toString('hex')}`);
    const malleated = Buffer.concat([
        Buffer.from([27 + ((flag >> 2) ^ 1) * 4 + ((flag & 3) ^ 1)]),
        raw.subarray(1, 33),
        Buffer.from((N - s).toString(16).padStart(64, '0'), 'hex'),
    ]);
    const other = withSig(pair.ballot, malleated.toString('base64'));
    if (anchorDigest(other) === anchorDigest(pair.ballot)) throw new Error('v29: the malleated form has the same digest');
    out.push({
        file: 'v29-anchor-over-malleated-copy.json',
        body: anchoredVector({
            description:
                'anchored poll (SPEC §4.6, SECURITY.md): a P2PKH ballot signed in the legacy BIP-137 form, and a malleated form of its signature with another header byte for the same recovery id, S replaced by n - S and the recovery parity flipped. Both verify. Their bytes differ, so each has its own anchor_digest. The signature as signed is stamped five blocks after H_close + G, the malleated form in time. The ballot takes the lower anchor and counts. A tallier that folds the malleated form into the signature it came from finds only the late anchor and drops the ballot',
            type: 'p2pkh',
            format: 'bip137',
            pair,
            ballots: [pair.ballot, other],
            anchors: { [anchorDigest(pair.ballot)]: 925041, [anchorDigest(other)]: 924995 },
            outcomes: [{ outcome: 'ACCEPT' }, { outcome: 'ACCEPT' }],
            counted: true,
        }),
    });
}

// v30: a legacy BIP-137 signature published twice: first with the smp prefix, which sends the
// verifier to the BIP-322 simple path, where it fails, then bare, where it verifies. Both decode to
// the same bytes, so both have one anchor_digest, and its stamp, in time, counts the ballot. A tallier
// that groups copies by their bytes before verifying them, and keeps the first, drops the ballot.
{
    const pair = signedPair('p2pkh', { ...ANCHORED, question: 'Do we ship the prefixed ballot?' }, CAST);
    const prefixed = withSig(pair.ballot, `smp${pair.ballot.sig.value}`);
    const digest = anchorDigest(pair.ballot);
    if (anchorDigest(prefixed) !== digest) throw new Error('v30: the prefixed copy has its own digest');
    out.push({
        file: 'v30-anchor-over-prefixed-copy.json',
        body: anchoredVector({
            description:
                'anchored poll (SPEC §4.6, §7.4): a P2PKH ballot signed in the legacy BIP-137 form, published twice: first with the smp prefix in front of its signature, then bare. The prefix makes the verifier read the bytes as a BIP-322 simple signature, so that copy fails (E_BAD_SIG), and the bare copy verifies. Both decode to the same bytes and have one anchor_digest; its stamp is in time and the ballot counts. A tallier that groups copies by their signature bytes before verifying them, and keeps the first, drops the ballot',
            type: 'p2pkh',
            format: 'bip137',
            pair,
            ballots: [prefixed, pair.ballot],
            anchors: { [digest]: 924990 },
            outcomes: [{ outcome: 'REJECT', error_code: 'E_BAD_SIG' }, { outcome: 'ACCEPT' }],
            counted: true,
        }),
    });
}

for (const { file, body } of out) {
    writeFileSync(join(HERE, file), JSON.stringify(body, null, 2) + '\n', 'utf8');
    console.log(`${file}: ${body.inputs.poll.creator}`);
}

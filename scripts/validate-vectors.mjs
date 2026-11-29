#!/usr/bin/env node
// Validate the committed test vectors without a JS SDK:
//   - Every JSON file parses.
//   - Required fields present.
//   - poll_canonical is byte-identical to what canonicalize() produces.
//   - poll_id / ballot_id / reveal_id match SHA-256(poll_canonical) etc.
//   - anchor_digests match SHA-256 of each signed ballot with its signature
//     in canonical text (SPEC §7.4), and every anchors key names one of the
//     vector's ballots.
//
// Purely node-native: @noble is the only extra but we use node:crypto to
// avoid needing a package.json in the spec repo.
//
// Run: node scripts/validate-vectors.mjs
// Exits non-zero if any vector fails.

import { createHash, createPrivateKey, createPublicKey } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const VECTORS_DIR = resolve(__dirname, '..', 'test-vectors');

// ---- Canonicalization (RFC 8785 + our constraints; mirror of vote-core) --

function canonicalize(value) {
    if (value === null) return 'null';
    if (typeof value === 'boolean') return value ? 'true' : 'false';
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) throw new Error('non-finite number');
        return String(value);
    }
    if (typeof value === 'string') return escapeString(value);
    if (Array.isArray(value)) return '[' + value.map(canonicalize).join(',') + ']';
    if (typeof value === 'object') {
        const keys = Object.keys(value).sort();
        return (
            '{' +
            keys.map((k) => escapeString(k) + ':' + canonicalize(value[k])).join(',') +
            '}'
        );
    }
    throw new Error('unsupported type: ' + typeof value);
}

function escapeString(s) {
    let out = '"';
    for (const ch of s) {
        const cp = ch.codePointAt(0);
        if (ch === '"') out += '\\"';
        else if (ch === '\\') out += '\\\\';
        else if (cp < 0x20) out += '\\u' + cp.toString(16).padStart(4, '0');
        else out += ch;
    }
    return out + '"';
}

function canonicalBytes(v) {
    return canonicalize(v) + '\n';
}

function sha256Hex(utf8) {
    return createHash('sha256').update(Buffer.from(utf8, 'utf8')).digest('hex');
}

function idOf(obj) {
    const clone = structuredClone(obj);
    if (clone.sig) clone.sig.value = '';
    return sha256Hex(canonicalBytes(clone));
}

// SPEC §7.4 canonical_sig: drop an smp prefix, decode leniently (whitespace as
// JavaScript's \s, either alphabet, padding optional, unused bits ignored), and
// re-encode as standard padded base64. Null when it does not decode.
function canonicalSig(value) {
    if (/^(ful|pof)/.test(value)) return null;
    const body = value.startsWith('smp') ? value.slice(3) : value;
    const clean = body.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
    if (!/^[A-Za-z0-9+/]*$/.test(clean) || clean.length % 4 === 1) return null;
    const bytes = Buffer.from(clean, 'base64');
    return bytes.length > 0 ? bytes.toString('base64') : null;
}

function anchorDigest(ballot) {
    const sig = canonicalSig(ballot.sig.value);
    return sig === null ? null : sha256Hex(canonicalBytes({ ...ballot, sig: { ...ballot.sig, value: sig } }));
}

// X25519 public key of a raw 32-byte secret key, through its PKCS#8 form (RFC 8410).
function x25519PublicHex(skHex) {
    const der = Buffer.concat([Buffer.from('302e020100300506032b656e04220420', 'hex'), Buffer.from(skHex, 'hex')]);
    const spki = createPublicKey(createPrivateKey({ key: der, format: 'der', type: 'pkcs8' }));
    return spki.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
}

// ---- Validator -----------------------------------------------------------

const files = readdirSync(VECTORS_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort();

if (files.length < 5) {
    console.error(`✗ expected ≥ 5 vectors in ${VECTORS_DIR}, found ${files.length}`);
    process.exit(1);
}

let failures = 0;

for (const name of files) {
    const text = readFileSync(join(VECTORS_DIR, name), 'utf8');
    let vec;
    try {
        vec = JSON.parse(text);
    } catch (err) {
        console.error(`✗ ${name}: invalid JSON — ${err.message}`);
        failures++;
        continue;
    }

    const issues = [];
    const { inputs, expected } = vec;
    if (!inputs?.poll) issues.push('missing inputs.poll');
    if (!expected?.poll_id) issues.push('missing expected.poll_id');
    if (!expected?.poll_canonical) issues.push('missing expected.poll_canonical');

    if (inputs?.poll) {
        const computedPollId = idOf(inputs.poll);
        if (computedPollId !== expected.poll_id) {
            issues.push(
                `poll_id drift: got ${computedPollId}, expected ${expected.poll_id}`
            );
        }
        const clone = structuredClone(inputs.poll);
        if (clone.sig) clone.sig.value = '';
        const canonical = canonicalBytes(clone);
        if (canonical !== expected.poll_canonical) {
            issues.push('poll_canonical drift');
        }
    }

    if (Array.isArray(inputs?.ballots) && Array.isArray(expected?.ballot_ids)) {
        for (let i = 0; i < inputs.ballots.length; i++) {
            const b = inputs.ballots[i];
            const expId = expected.ballot_ids[i];
            if (!expId) {
                issues.push(`ballot #${i} has no expected id`);
                continue;
            }
            const got = idOf(b);
            if (got !== expId) {
                issues.push(
                    `ballot_id #${i} drift: got ${got}, expected ${expId}`
                );
            }
        }
    }

    // SPEC §4.6, §7.4: an anchored vector lists each ballot's anchor_digest, keys its anchors by them,
    // and may key one by a ballot_id only to show that such a stamp anchors nothing.
    if (inputs?.anchors && !Array.isArray(expected?.anchor_digests)) issues.push('anchors given but no expected.anchor_digests');
    if (Array.isArray(expected?.anchor_digests)) {
        const ballots = inputs?.ballots ?? [];
        if (expected.anchor_digests.length !== ballots.length) issues.push('anchor_digests does not list every ballot');
        ballots.forEach((b, i) => {
            const got = anchorDigest(b);
            if (got !== expected.anchor_digests[i]) issues.push(`anchor_digest #${i} drift: got ${got}, expected ${expected.anchor_digests[i]}`);
            if (expected.ballot_ids?.includes(got)) issues.push(`anchor_digest #${i} equals a ballot_id`);
        });
        for (const key of Object.keys(inputs?.anchors ?? {})) {
            if (!expected.anchor_digests.includes(key) && !expected.ballot_ids?.includes(key)) {
                issues.push(`anchors key ${key.slice(0, 12)}… names no ballot in the vector`);
            }
        }
    }

    // SPEC §10.3, SECURITY Scenario 13: the reveal key must open what was sealed to reveal_pk.
    if (inputs?.reveal && inputs?.poll?.mode === 'secret') {
        if (x25519PublicHex(inputs.reveal.reveal_sk) !== inputs.poll.reveal_pk) {
            issues.push("reveal_sk is not the X25519 key for the poll's reveal_pk");
        }
    }

    if (inputs?.reveal && expected?.reveal_id) {
        const got = idOf(inputs.reveal);
        if (got !== expected.reveal_id) {
            issues.push(`reveal_id drift: got ${got}, expected ${expected.reveal_id}`);
        }
    }

    // SPEC §8: every result carries basis; counted is sorted and names input ballots.
    const results = expected?.tally_with_utxos ?? {};
    for (const key of ['expected_result', 'expected_result_pre_reveal', 'expected_result_post_reveal']) {
        const r = results[key];
        if (!r) continue;
        if (r.basis !== 'anchored' && r.basis !== 'voter_clocks') issues.push(`${key} has no basis`);
        if (Array.isArray(r.counted)) {
            if (r.counted.some((id) => !expected.ballot_ids?.includes(id))) {
                issues.push(`${key}.counted names a ballot not in the inputs`);
            }
            if (r.counted.join() !== [...r.counted].sort().join()) issues.push(`${key}.counted is not sorted`);
        }
    }

    if (issues.length) {
        console.error(`✗ ${name}`);
        for (const i of issues) console.error(`  - ${i}`);
        failures++;
    } else {
        console.log(`✓ ${name}`);
    }
}

if (failures) {
    console.error(`\n${failures}/${files.length} vector(s) failed`);
    process.exit(1);
}
console.log(`\n${files.length}/${files.length} vectors validated`);

import { apiFetch } from '../../../hooks/useApiFetch';

/**
 * Discovering a subject's waveform recordings from the bucket.
 *
 * There is no waveform index table — `cadaFiles` holds 1086 rows and none are
 * `.hea`/`.dat`. The records live on disk under BUCKET_PATH and are listed
 * through the existing `GET /api/bucket/<path>` endpoint, so this needs no
 * server change.
 *
 * Two layouts exist in the bucket, and they carry their start time in
 * different places:
 *
 *   output/EPICU_E4104A/EPICU_E4104A-1693584000-2023-09-01_12-00-00.hea
 *     the epoch is in the filename. Duration is taken from the gap to the
 *     next record, so placing them costs no decode.
 *
 *   waveforms/mimic_iv/p169/p16955095/82284982/82284982.hea      (master)
 *   waveforms/mimic_iv/p169/p16955095/82284982/82284982_0000.hea (segments)
 *     MIMIC-IV multi-segment records. The segment headers have no base time,
 *     but the master header does (`14:30:58.417 21/11/2150`), date-shifted the
 *     same way as the MIMIC-IV clinical tables. wfdb reads the master record
 *     as one continuous signal, so one tiny `/api/waveform/wfdb` read per
 *     study folder gives StartTime + DurationSec, and the panel opens the
 *     master record directly. The master header also names `subject_id` and
 *     `hadm_id` in its comments, but the decoder does not return comments yet
 *     (B-145).
 */

interface BucketEntry {
  type: 'file' | 'dir';
  path: string;
}

interface BucketListing {
  fileLength: number;
  files: BucketEntry[];
}

export interface WaveformRecord {
  /** Bucket path without the .hea suffix — what /api/waveform/wfdb wants. */
  record: string;
  /** Epoch ms, from the filename. Null when the layout carries no timestamp. */
  startMs: number | null;
  /** Seconds, inferred from the next record's start (continuous recording). */
  durationSec: number | null;
  label: string;
}

/** `EPICU_E4104A-1693584000-...` -> 1693584000. Seconds since epoch. */
const epochFromName = (name: string): number | null => {
  const m = name.match(/-(\d{10})(?:\D|$)/);
  if (!m) return null;
  const secs = Number(m[1]);
  return Number.isFinite(secs) ? secs * 1000 : null;
};

const listDir = (path: string) =>
  apiFetch<BucketListing>(`/api/bucket/${path.split('/').map(encodeURIComponent).join('/')}`);

interface WfdbProbe {
  StartTime: string | null;
  DurationSec: number;
}

/**
 * Start and length of one record, from the smallest read the decoder allows
 * (one frame). StartTime has no timezone and is parsed as local time, as the
 * waveform panel does, so the timeline and the panel show the same clock.
 */
async function probeRecord(record: string): Promise<{ startMs: number | null; durationSec: number | null }> {
  const params = new URLSearchParams({ filename: record, offset: '0', range: '0.001' });
  const res = await apiFetch<WfdbProbe>(`/api/waveform/wfdb?${params}`);
  const startMs = res.StartTime ? new Date(res.StartTime).getTime() : NaN;
  return {
    startMs: Number.isFinite(startMs) ? startMs : null,
    durationSec: Number.isFinite(res.DurationSec) ? res.DurationSec : null,
  };
}

/** Each probe spawns Python on the server; keep a subject's probes to a few at a time. */
const PROBE_CONCURRENCY = 4;

async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * MIMIC-IV master records under `prefix`: the prefix itself when it is a
 * study folder (`…/82284982` holding `82284982.hea`), otherwise each study
 * folder below it (a subject folder such as `…/p16955095`).
 */
async function mimicMasterRecords(prefix: string, listing: BucketListing): Promise<string[]> {
  const folder = prefix.split('/').filter(Boolean).pop() ?? '';
  const masterHere = listing.files.some((f) => f.type === 'file' && f.path === `${folder}.hea`);
  if (masterHere) return [`${prefix}/${folder}`];

  const studies = listing.files.filter((f) => f.type === 'dir').map((f) => f.path);
  const found = await mapLimited(studies, PROBE_CONCURRENCY, async (study) => {
    const inner = await listDir(`${prefix}/${study}`).catch(() => null);
    const has = inner?.files.some((f) => f.type === 'file' && f.path === `${study}.hea`);
    return has ? `${prefix}/${study}/${study}` : null;
  });
  return found.filter((r): r is string => r != null);
}

/**
 * Records under one bucket prefix, ordered in time.
 *
 * EPICU: duration is taken from the gap to the next record rather than by
 * decoding each one: a subject can have 86 records, and the wfdb decoder
 * shells out to Python per call. For a continuous recording the gap *is* the
 * duration, and the exact value is read when a record is actually opened.
 *
 * MIMIC-IV: one probe per study folder (a subject has a handful), which gives
 * the exact start and length.
 */
export async function listWaveformRecords(prefix: string): Promise<WaveformRecord[]> {
  const listing = await listDir(prefix);

  const heads = listing.files
    .filter((f) => f.type === 'file' && f.path.endsWith('.hea'))
    .map((f) => {
      const stem = f.path.replace(/\.hea$/, '');
      return {
        record: `${prefix}/${stem}`,
        startMs: epochFromName(stem),
        durationSec: null as number | null,
        label: stem,
      };
    })
    .filter((r) => r.startMs !== null)
    .sort((a, b) => (a.startMs! - b.startMs!));

  if (!heads.length) {
    const masters = await mimicMasterRecords(prefix, listing);
    const probed = await mapLimited(masters, PROBE_CONCURRENCY, async (record) => {
      const meta = await probeRecord(record).catch(() => null);
      return meta?.startMs != null
        ? { record, startMs: meta.startMs, durationSec: meta.durationSec, label: record.split('/').pop() ?? record }
        : null;
    });
    return probed
      .filter((r): r is WaveformRecord => r != null)
      .sort((a, b) => a.startMs! - b.startMs!);
  }

  // Continuous recording: each block runs until the next one starts. The last
  // gets the median of the others so it is not drawn as a zero-width sliver.
  const gaps: number[] = [];
  for (let i = 0; i < heads.length - 1; i += 1) {
    const gap = (heads[i + 1].startMs! - heads[i].startMs!) / 1000;
    heads[i].durationSec = gap;
    if (gap > 0) gaps.push(gap);
  }
  if (heads.length) {
    const sorted = [...gaps].sort((a, b) => a - b);
    heads[heads.length - 1].durationSec = sorted.length
      ? sorted[Math.floor(sorted.length / 2)]
      : 3600;
  }

  return heads;
}

/** Subject folders under a root, e.g. `output` -> EPICU_E4103A, E4104A, … */
export async function listWaveformSubjects(root: string): Promise<string[]> {
  const listing = await listDir(root);
  return listing.files.filter((f) => f.type === 'dir').map((f) => f.path);
}

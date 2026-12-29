import type {StyleCall} from './brief.ts';
import type {RotationStudy} from './rotation-study.ts';

export interface Sample {
  date: string;
  id: string;
  label: string;
  next: string | null;
  actual: boolean | null;
  calls: {model: string; call: StyleCall | 'late'; reportId: string}[];
}
export interface Verification {
  samples: Sample[];
  study: RotationStudy | null;
}

const ratio = (n: number, total: number) => total ? n / total : null;

// Build a single intersection before scoring anyone, including the baseline.
export function compare(samples: Sample[], models: string[]) {
  const matched: Sample[] = [];
  const scores = [null, ...models].map(model => ({model, correct:0, falsePositive:0, negative:0, alerts:0}));
  for (const row of samples) {
    if (row.actual === null || !models.length) continue;
    const calls = models.map(m => row.calls.find(c => c.model === m)?.call);
    if (calls.some(c => c !== 'continue' && c !== 'break')) continue;
    matched.push(row);
    scores.forEach((score, i) => {
      const positive = i === 0 || calls[i - 1] === 'continue';
      if (positive === row.actual) score.correct++;
      if (positive) score.alerts++;
      if (!row.actual) {
        score.negative++;
        if (positive) score.falsePositive++;
      }
    });
  }
  const n = matched.length;
  return {matched, unverified: ratio(samples.length - n, samples.length),
    scores: scores.map(s => ({...s, hit:ratio(s.correct, n),
      falseRate:ratio(s.falsePositive, s.negative), falseShare:ratio(s.falsePositive, s.alerts)}))};
}

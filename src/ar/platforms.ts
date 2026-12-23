import type { GlbFacts } from './gltf.ts';

export type PlatformId = 'tiktok' | 'snapchat';

export interface PlatformCheck {
  label: string;
  /** The platform's own figure, in words. */
  limit: string;
  measured: string;
  /** `fail` breaks a published limit; `warn` misses a published recommendation. */
  status: 'pass' | 'fail' | 'warn';
  source: string;
}

export interface PlatformReport {
  /** True when no published limit is broken. Recommendations do not count. */
  passed: boolean;
  platforms: { id: PlatformId; name: string; passed: boolean; checks: PlatformCheck[] }[];
  /** What a file cannot show. */
  notChecked: string[];
  /** When the platforms' pages were last read. */
  limitsRead: string;
}

const EFFECT_HOUSE = 'https://effecthouse.tiktok.com/learn/guides/getting-started/technical-guidelines/technical-optimization';
const EFFECT_HOUSE_3D = 'https://effecthouse.tiktok.com/learn/guides/workspace/assets/asset-preparation/3d';
const LENS_SUBMISSION = 'https://docs.lensstudio.com/publish/submit-and-review/submission-guidelines';
const LENS_PERFORMANCE = 'https://docs.lensstudio.com/publish/performance-and-optimization/performance-optimization-guide';

const MB = 1024 * 1024;
const count = (n: number) => n.toLocaleString('en-US');
const size = (bytes: number) => (bytes >= MB / 10 ? `${(bytes / MB).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** Compares a model with what TikTok and Snapchat publish. It cannot tell whether either will accept an effect. */
export function checkPlatforms(facts: GlbFacts, ids: PlatformId[]): PlatformReport {
  const at = (label: string, ok: boolean, limit: string, measured: string, source: string, miss: 'fail' | 'warn' = 'fail'): PlatformCheck =>
    ({ label, limit, measured, status: ok ? 'pass' : miss, source });
  const { textures } = facts;
  const longest = textures.reduce((n, t) => Math.max(n, t.width, t.height), 0);
  const unread = textures.some((t) => !t.width);
  const dimensions = !textures.length ? 'no textures' : unread ? 'size could not be read' : `${count(longest)} px`;
  const heaviest = textures.reduce((n, t) => Math.max(n, t.bytes), 0);
  const power = (n: number) => n > 0 && (n & (n - 1)) === 0;
  const lists: Record<PlatformId, { name: string; checks: PlatformCheck[] }> = {
    tiktok: {
      name: 'TikTok Effect House',
      checks: [
        at('File size', facts.bytes <= 8 * MB, 'at most 8 MB for the whole effect', size(facts.bytes), EFFECT_HOUSE),
        at('Texture size', !unread && longest <= 1024, 'at most 1,024 × 1,024 px', dimensions, EFFECT_HOUSE),
        at('Texture file', heaviest < MB, 'under 1 MB each', textures.length ? size(heaviest) : 'no textures', EFFECT_HOUSE_3D),
        at('Texture shape', textures.every((t) => t.width === t.height && power(t.width)), 'square, with sides a power of two', textures.length ? textures.map((t) => (t.width ? `${t.width} × ${t.height}` : 'unknown')).join(', ') : 'no textures', EFFECT_HOUSE_3D, 'warn'),
        at('Triangles', facts.triangles <= 200_000, 'at most 200,000', count(facts.triangles), EFFECT_HOUSE),
        at('Triangles, recommended', facts.triangles < 20_000, 'under 20,000 for one model', count(facts.triangles), EFFECT_HOUSE_3D, 'warn'),
      ],
    },
    snapchat: {
      name: 'Snapchat Lens Studio',
      checks: [
        at('File size', facts.bytes <= 8 * MB, 'at most 8 MB for the whole Lens', size(facts.bytes), LENS_SUBMISSION),
        at('Texture size', !unread && longest <= 2048, 'at most 2,048 × 2,048 px', dimensions, LENS_SUBMISSION),
        at('Triangles', facts.triangles <= (facts.joints ? 60_000 : 100_000), facts.joints ? 'at most 60,000 for a model with joints' : 'at most 100,000', count(facts.triangles), LENS_PERFORMANCE),
      ],
    },
  };
  const platforms = ids.map((id) => ({ id, name: lists[id].name, passed: lists[id].checks.every((c) => c.status !== 'fail'), checks: lists[id].checks }));
  return {
    passed: platforms.every((p) => p.passed), platforms,
    notChecked: ['Memory use and frame rate on a phone', 'The rest of the effect the model is placed in', 'Each platform’s content review'],
    limitsRead: '2026-12-23',
  };
}

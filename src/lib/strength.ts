// Passphrase strength via zxcvbn-ts. Loaded on demand: the dictionaries are large and
// only the create/recover screens need them.

export type Strength = { score: 0 | 1 | 2 | 3 | 4; warning: string; suggestions: string[]; crackTime: string };

export const MIN_SCORE = 3;
export const MIN_LENGTH = 12;

let ready: Promise<(pw: string, inputs: string[]) => Strength> | null = null;

function load() {
  ready ??= (async () => {
    const [{ ZxcvbnFactory }, common, en] = await Promise.all([
      import("@zxcvbn-ts/core"),
      import("@zxcvbn-ts/language-common"),
      import("@zxcvbn-ts/language-en"),
    ]);
    const z = new ZxcvbnFactory({
      dictionary: { ...common.dictionary, ...en.dictionary },
      graphs: common.adjacencyGraphs,
      translations: en.translations,
    });
    return (pw: string, inputs: string[]) => {
      const r = z.check(pw, [...inputs.filter(Boolean), "lookthrough", "net worth", "portfolio"]);
      return {
        score: r.score,
        warning: r.feedback.warning ?? "",
        suggestions: r.feedback.suggestions,
        crackTime: r.crackTimes.offlineSlowHashingXPerSecond.display,
      };
    };
  })();
  return ready;
}

/** Start loading early (e.g. when the create screen mounts). */
export const preloadStrength = () => void load();

export async function measure(pw: string, inputs: string[] = []): Promise<Strength> {
  return (await load())(pw, inputs);
}

export function strongEnough(pw: string, s: Strength | null): boolean {
  return pw.length >= MIN_LENGTH && !!s && s.score >= MIN_SCORE;
}

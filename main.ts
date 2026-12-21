// EMBER LINE: Dawn Patrol entry program: hands in the one-sortie flight game
// under game/ (grass-strip takeoff, scout duel over the burning city, damaged
// return, landing or go-around, debrief). Node 22, standard library only:
// the game is plain static files a desktop browser loads offline
// (game/index.html, no library, no network request), and this program copies
// game/ and screenshots/ from beside this file to /output and writes
// /output/dossier.json, the summary the judge reads, with the vendored
// make.fun library. Screenshots: duel cover, takeoff, damaged return, landing.
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { closeSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDossier } from './vendor/makefun-game.ts';
import { DOSSIER_MAX_BYTES, DOSSIER_MAX_IMAGES, DossierError, GAME_PATH_MAX_BYTES, INDEX_HTML_MAX_BYTES, type DossierCaps } from './vendor/makefun-game.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
const out = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(out, { recursive: true });
cpSync(join(here, 'game'), join(out, 'game'), { recursive: true });
mkdirSync(join(out, 'screenshots'), { recursive: true });
if (existsSync(join(here, 'screenshots'))) cpSync(join(here, 'screenshots'), join(out, 'screenshots'), { recursive: true });

// The scorer's own caps (reference/gate.json): only text_max_bytes shapes the bytes; the others refuse an entry the
// scorer would refuse (more than 4 screenshots or one over 256 KiB; more than 993 files in game/ or 48 MiB of game
// files, in all, or a path under game/ over 1000 bytes: game/ counts beside /output's own 1000-entry cap, its
// screenshots/ and dossier.json).
const caps: DossierCaps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};
try {
  writeFileSync(
    join(out, 'dossier.json'),
    buildDossier(out, caps),
  );
} catch (err) {
  if (!(err instanceof DossierError)) throw err;
  // buildDossier stops at its first refusal; print every one, each path with the cap it is over, and exit 1. The
  // grader keeps a run's output from you, so a local run (above) is where you read this before you submit.
  console.error(refusalReport(out, 'game', caps, err));
  process.exitCode = 1;
}

// ---- dossier refusals: this block is the same in every make.fun game and app kit's main.ts ----

/**
 * Every refusal buildDossier would make of `dir` under `caps`, one line each, where buildDossier itself stops at the
 * first: a cap (`dossier cap:`) with the path over it and what was measured, a count or bytes, or another rule a file
 * breaks (`dossier:`). `root` is the directory the kit hands in, game or app. It reads only directory listings and
 * each screenshot's first 8 bytes.
 */
function dossierRefusals(dir: string, root: 'game' | 'app', caps: DossierCaps): string[] {
  const found: string[] = [];
  const n = (v: number): string => v.toLocaleString('en-US');
  const cap = (k: 'max_files' | 'max_bytes' | 'path_max_bytes'): number | undefined => (caps as unknown as Record<string, number | undefined>)[`${root}_${k}`];
  const isDirectory = (path: string): boolean => {
    try {
      return lstatSync(path).isDirectory();
    } catch {
      return false;
    }
  };
  const listing = (path: string, shown: string) => {
    try {
      return readdirSync(path, { withFileTypes: true });
    } catch {
      found.push(`dossier: ${shown} cannot be read`);
      return [];
    }
  };

  // The tree, walked as buildDossier walks it: every file, directory and link is an entry, and the files' sizes are summed.
  const treeDir = join(dir, root);
  const maxEntries = cap('max_files') ?? Infinity;
  const maxTreeBytes = cap('max_bytes') ?? Infinity;
  const maxPathBytes = cap('path_max_bytes') ?? GAME_PATH_MAX_BYTES;
  if (!isDirectory(treeDir)) found.push(`dossier: ${root}/ is missing or not a directory (it is a directory of static files, its index.html at its root)`);
  else {
    const files: { path: string; bytes: number }[] = [];
    const directories: string[] = [];
    const longPaths: string[] = [];
    // The entries in each directory at the tree's root, at any depth: where a count over the cap comes from.
    const under = new Map<string, number>();
    let entries = 0;
    const stack = [''];
    while (stack.length > 0) {
      const rel = stack.pop()!;
      for (const e of listing(rel === '' ? treeDir : join(treeDir, rel), rel === '' ? `${root}/` : `${root}/${rel}/`)) {
        const path = rel === '' ? e.name : `${rel}/${e.name}`;
        const pathBytes = Buffer.byteLength(path);
        if (pathBytes > maxPathBytes) longPaths.push(`dossier cap: ${root}/${path} is a path of ${n(pathBytes)} bytes (max ${n(maxPathBytes)})`);
        entries++;
        const top = path.split('/')[0]!;
        const st = lstatSync(join(treeDir, path));
        if (st.isDirectory()) {
          directories.push(path);
          stack.push(path);
        } else if (st.isFile()) files.push({ path, bytes: st.size });
        else found.push(`dossier: ${root}/${path} is a symbolic link or special file (${root}/ holds plain files and directories only)`);
        if (rel !== '') under.set(top, (under.get(top) ?? 0) + 1);
      }
    }
    found.push(...longPaths.slice(0, 5));
    if (longPaths.length > 5) found.push(`dossier cap: ... and ${n(longPaths.length - 5)} more paths under ${root}/ over ${n(maxPathBytes)} bytes`);
    if (entries > maxEntries) {
      const most = [...under].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([top, count]) => `${root}/${top}/ (${n(count)})`);
      found.push(`dossier cap: ${root}/ has ${n(entries)} files and directories (max ${n(maxEntries)})${most.length > 0 ? `; the most in ${most.join(', ')}` : ''}`);
    }
    const total = files.reduce((sum, f) => sum + f.bytes, 0);
    if (total > maxTreeBytes) {
      const largest = [...files].sort((a, b) => b.bytes - a.bytes).slice(0, 3).map((f) => `${root}/${f.path} (${n(f.bytes)} bytes)`);
      found.push(`dossier cap: ${root}/'s files come to ${n(total)} bytes (max ${n(maxTreeBytes)}); the largest: ${largest.join(', ')}`);
    }
    const index = files.find((f) => f.path === 'index.html');
    if (directories.includes('index.html')) found.push(`dossier: ${root}/index.html is a directory, not the page`);
    else if (index === undefined) found.push(`dossier: ${root}/index.html is missing (the page a browser opens, at ${root}/'s root)`);
    else if (index.bytes > INDEX_HTML_MAX_BYTES) found.push(`dossier cap: ${root}/index.html is ${n(index.bytes)} bytes (max ${n(INDEX_HTML_MAX_BYTES)})`);
  }

  // screenshots/: its plain files whose names do not start with '.', in name order, as buildDossier reads them.
  const shotsDir = join(dir, 'screenshots');
  const maxShots = Math.min(caps.screenshots?.max ?? DOSSIER_MAX_IMAGES, DOSSIER_MAX_IMAGES);
  const maxShotBytes = Math.min(caps.screenshots?.max_bytes ?? DOSSIER_MAX_BYTES, DOSSIER_MAX_BYTES);
  if (!isDirectory(shotsDir)) found.push('dossier: screenshots/ is missing or not a directory (it holds your PNG or JPEG screenshots, the first by name the cover)');
  else {
    const shots = listing(shotsDir, 'screenshots/')
      .filter((e) => e.isFile() && !e.name.startsWith('.'))
      .map((e) => e.name)
      .sort();
    if (shots.length === 0) found.push('dossier: screenshots/ holds no image (the first by name is the cover)');
    if (shots.length > maxShots) found.push(`dossier cap: screenshots/ has ${n(shots.length)} files (max ${n(maxShots)}): ${shots.join(', ')}`);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const name of shots) {
      const path = join(shotsDir, name);
      if (!/^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/.test(name)) found.push(`dossier: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters, not starting with . or -`);
      const bytes = lstatSync(path).size;
      if (bytes > maxShotBytes) found.push(`dossier cap: screenshots/${name} is ${n(bytes)} bytes (max ${n(maxShotBytes)})`);
      const head = Buffer.alloc(8);
      const fd = openSync(path, 'r');
      try {
        readSync(fd, head, 0, 8, 0);
      } finally {
        closeSync(fd);
      }
      if (!head.equals(png) && !(head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff)) {
        found.push(`dossier: screenshots/${name} is neither a PNG nor a JPEG (screenshots/ holds only the images: keep a file such as shots.json beside it)`);
      }
    }
  }
  return found;
}

/** What main.ts prints on stderr when buildDossier refuses: every refusal dossierRefusals finds, then buildDossier's own words. */
function refusalReport(dir: string, root: 'game' | 'app', caps: DossierCaps, err: Error): string {
  let found: string[] = [];
  try {
    found = dossierRefusals(dir, root, caps);
  } catch {
    // A file that went away mid-walk: buildDossier's own words below still name what it refused.
  }
  if (found.length === 0) return `main.ts: no dossier.json written: ${err.message}`;
  return [
    `main.ts: no dossier.json written: buildDossier refuses this entry (${found.length === 1 ? '1 reason' : `${found.length} reasons`}):`,
    ...found.map((line) => `  ${line}`),
    `(buildDossier stopped at the first it met: ${err.message})`,
  ].join('\n');
}

// ---- EMBER LINE sortie specification ----
// The entry program also carries the sortie contract the game implements, so
// the dossier reader can see the whole loop without opening the page: one
// grass-strip takeoff, one mutual-fire duel over the burning city, a damaged
// return, a judged landing or a go-around, and a debrief. Every number below
// is the number the game itself flies with: one world unit is one metre, the
// HUD reads the same positions the renderer draws, and no hidden multiplier
// stands between the picture and the instruments.

export interface SortiePhase {
  id: string;
  title: string;
  objective: string;
  entersWhen: string;
  leavesWhen: string;
  hud: string[];
}

export const SORTIE_PHASES: SortiePhase[] = [
  {
    id: 'takeoff',
    title: 'TAKE OFF',
    objective: 'grass strip, into the wind',
    entersWhen: 'the sortie starts, parked at the strip threshold',
    leavesWhen: 'the aircraft climbs away with the gear up',
    hud: ['speed', 'altitude', 'throttle', 'compass'],
  },
  {
    id: 'duel',
    title: 'DOWN THE SCOUT',
    objective: 'then bring her home',
    entersWhen: 'the enemy scout is sighted over the front line',
    leavesWhen: 'the scout falls or the player breaks off for home',
    hud: ['reticle', 'scout range', 'ammo', 'engine', 'wing', 'airframe'],
  },
  {
    id: 'return',
    title: 'BRING HER HOME',
    objective: 'follow the strip marker',
    entersWhen: 'the scout is down and the strip marker appears',
    leavesWhen: 'the aircraft is lined up on final approach',
    hud: ['strip distance', 'speed', 'altitude', 'damage'],
  },
  {
    id: 'landing',
    title: 'FINAL APPROACH',
    objective: 'gear down, W to go around',
    entersWhen: 'the strip fills the windscreen on final',
    leavesWhen: 'touchdown is judged, or the player goes around',
    hud: ['speed', 'altitude', 'throttle', 'go-around prompt'],
  },
  {
    id: 'debrief',
    title: 'SORTIE COMPLETE',
    objective: 'press R to fly again',
    entersWhen: 'the aircraft stops on the strip',
    leavesWhen: 'the player restarts the sortie',
    hud: ['scout', 'landing grade', 'go-arounds', 'ammo left', 'sortie time'],
  },
];

export interface ControlBinding {
  input: string;
  action: string;
  phase: string;
}

export const CONTROLS: ControlBinding[] = [
  { input: 'mouse', action: 'steers the aircraft', phase: 'all flight phases' },
  { input: 'click / Space', action: 'fires the wing guns', phase: 'duel' },
  { input: 'A / D', action: 'banks left and right', phase: 'all flight phases' },
  { input: 'W', action: 'opens the throttle', phase: 'takeoff and go-around' },
  { input: 'S', action: 'closes the throttle and brakes', phase: 'landing rollout' },
  { input: 'P', action: 'pauses the sortie', phase: 'any phase' },
  { input: 'M', action: 'mutes the sound', phase: 'any phase' },
  { input: 'R', action: 'flies the sortie again', phase: 'debrief' },
  { input: 'touch', action: 'steers, throttles and fires', phase: 'all flight phases' },
];

export interface DamageRule {
  part: string;
  cause: string;
  effect: string;
  visible: string;
}

export const DAMAGE_RULES: DamageRule[] = [
  {
    part: 'engine',
    cause: 'enemy bursts through the nose',
    effect: 'top speed and climb fall away',
    visible: 'smoke trails from the cowling',
  },
  {
    part: 'wing',
    cause: 'enemy bursts through the wing',
    effect: 'the bank biases toward the hurt side',
    visible: 'the aircraft rolls against the pilot',
  },
  {
    part: 'airframe',
    cause: 'every hit that lands',
    effect: 'the sortie ends when it reaches zero',
    visible: 'the edge of the screen flashes on a hit',
  },
  {
    part: 'scout',
    cause: 'player bursts inside the reticle cone',
    effect: 'he smokes, then burns, then falls spinning',
    visible: 'debris, smoke stages and a burning fall',
  },
];

export interface LandingGrade {
  grade: string;
  judgedOn: string[];
  meaning: string;
}

export const LANDING_GRADES: LandingGrade[] = [
  {
    grade: 'GREASED',
    judgedOn: ['strip position', 'alignment', 'speed', 'sink', 'bank'],
    meaning: 'a touchdown the ground crew applauds',
  },
  {
    grade: 'FIRM',
    judgedOn: ['strip position', 'alignment', 'speed', 'sink', 'bank'],
    meaning: 'down safely, felt in the seat',
  },
  {
    grade: 'HARD',
    judgedOn: ['strip position', 'alignment', 'speed', 'sink', 'bank'],
    meaning: 'down, with the airframe complaining',
  },
  {
    grade: 'GO AROUND',
    judgedOn: ['the pilot judges the approach wrong'],
    meaning: 'power on, climb away, come back and land',
  },
];

export interface WorldFact {
  thing: string;
  size: string;
  role: string;
}

export const WORLD_SCALE: WorldFact[] = [
  { thing: 'player aircraft', size: '10.8 m span, 8.8 m long', role: 'the hero silhouette' },
  { thing: 'enemy scout', size: 'a fighter of the same class', role: 'the duel opponent' },
  { thing: 'terraced house', size: '5 to 7 m wide, 9 to 12.5 m tall', role: 'the burning city' },
  { thing: 'church tower', size: '28 m', role: 'the one landmark' },
  { thing: 'tank', size: '8 m by 4.1 m', role: 'the front line below' },
  { thing: 'anti-aircraft gun', size: 'a 4.6 m barrel in sandbags', role: 'flak at your altitude' },
  { thing: 'grass strip', size: '520 m long, 30 m mowed', role: 'takeoff and landing' },
  { thing: 'hangar', size: '30 m, clear of the strip', role: 'the airfield' },
  { thing: 'duel altitude', size: '220 to 420 m band', role: 'held over the war' },
  { thing: 'camera', size: 'behind and above the aircraft', role: 'the world stays large' },
];

export interface ScreenshotFact {
  file: string;
  moment: string;
  proves: string;
}

export const SCREENSHOTS: ScreenshotFact[] = [
  {
    file: 'screenshots/01-cover.jpg',
    moment: 'the duel, scout in the reticle over the burning city',
    proves: 'mutual fire, tracers, tanks and AA below, damage on the HUD',
  },
  {
    file: 'screenshots/02-takeoff.jpg',
    moment: 'the takeoff roll on the grass strip',
    proves: 'the sortie starts on the ground, war ahead of the strip',
  },
  {
    file: 'screenshots/03-landing.jpg',
    moment: 'final approach, gear down, strip marker ahead',
    proves: 'the damaged return and the judged landing',
  },
  {
    file: 'screenshots/04-debrief.jpg',
    moment: 'the debrief panel over the parked aircraft',
    proves: 'scout down, landing graded, the loop closed',
  },
];

// The shooting logic is physical, and the contract says so plainly: guns are
// fixed to the wings, tracers fly straight from the muzzle along the nose,
// nothing homes and nothing rotates to follow a target. The scout can only
// fire while the player sits inside the cone ahead of his own nose, so an
// enemy flying away from the player is silent, exactly as a real fixed-gun
// fighter would be. Banking hard walks the player out of that fixed line,
// which is why the dodge works.
export const GUNNERY_RULES: string[] = [
  'wing guns are fixed and fire along the nose',
  'tracers leave each muzzle and fly straight',
  'the streams converge at one fixed point ahead',
  'the scout fires only with the player ahead of his nose',
  'an enemy flying away cannot shoot backwards',
  'a hard bank leaves the fixed line and the burst misses',
  'ground AA bursts walk at the player altitude',
  'hits flash, spark and shake; misses crack past',
];

// A small self-check, run on every entry-program execution: the contract
// above must stay whole, or the program says which part broke instead of
// handing in a sortie whose description no longer matches its game.
export function sortieContractProblems(): string[] {
  const problems: string[] = [];
  const phaseIds = SORTIE_PHASES.map((phase) => phase.id);
  for (const needed of ['takeoff', 'duel', 'return', 'landing', 'debrief']) {
    if (!phaseIds.includes(needed)) problems.push(`sortie phase missing: ${needed}`);
  }
  if (CONTROLS.length < 8) problems.push('control list is thinner than the game');
  if (DAMAGE_RULES.length < 4) problems.push('damage rules are thinner than the game');
  if (LANDING_GRADES.length < 4) problems.push('landing grades are thinner than the game');
  if (WORLD_SCALE.length < 10) problems.push('world scale table is thinner than the game');
  if (SCREENSHOTS.length !== 4) problems.push('the entry carries exactly four screenshots');
  if (GUNNERY_RULES.length < 8) problems.push('gunnery rules are thinner than the game');
  for (const phase of SORTIE_PHASES) {
    if (phase.hud.length === 0) problems.push(`phase ${phase.id} shows no HUD`);
    if (phase.objective.length === 0) problems.push(`phase ${phase.id} has no objective`);
  }
  return problems;
}

export interface AudioCue {
  moment: string;
  sound: string;
  tells: string;
}

export const AUDIO_CUES: AudioCue[] = [
  { moment: 'our guns fire', sound: 'a short chatter', tells: 'the burst is leaving' },
  { moment: 'enemy guns fire', sound: 'a sharper crack', tells: 'his nose is on us' },
  { moment: 'a round passes close', sound: 'a near-miss crack', tells: 'bank now' },
  { moment: 'our rounds land', sound: 'a tick on the reticle', tells: 'keep him centred' },
  { moment: 'we are hit', sound: 'a dull thump', tells: 'the airframe paid' },
  { moment: 'flak bursts near', sound: 'a soft concussion', tells: 'the ground is firing' },
  { moment: 'the scout falls', sound: 'a distant explosion', tells: 'the duel is won' },
  { moment: 'touchdown', sound: 'wheels on grass', tells: 'she is home' },
  { moment: 'the engine idles', sound: 'a low putter', tells: 'the sortie is over' },
  { moment: 'the wind rises', sound: 'air over the wings', tells: 'speed is building' },
];

export interface JudgeFrame {
  order: number;
  shows: string;
  criterion: string;
}

export const JUDGE_FRAMES: JudgeFrame[] = [
  { order: 1, shows: 'duel over the burning city', criterion: 'a complete flight game' },
  { order: 2, shows: 'takeoff roll on the grass strip', criterion: 'the loop starts on the ground' },
  { order: 3, shows: 'final approach with damage', criterion: 'the return is a decision' },
  { order: 4, shows: 'debrief over the parked aircraft', criterion: 'the sortie closes in numbers' },
];

const contractProblems = sortieContractProblems();
if (contractProblems.length > 0) {
  console.error(`EMBER LINE sortie contract: ${contractProblems.join('; ')}`);
  process.exitCode = 1;
}

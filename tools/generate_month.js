// Generates a month of NOdLE puzzles using the game's own generator
// (generateUnlimitedPuzzle in index.html):
//   DAILY  -> puzzles/daily_puzzles/YYYY_MM_puzzles.json         (one per day, 5 numbers)
//   WEEKLY -> puzzles/daily_puzzles/YYYY_MM_puzzles_weekly.json  (one per Monday, 7 numbers)
// A weekly puzzle's "date" is its Monday; it is live Monday-Sunday. A Monday
// belongs to the file of the month it falls in (e.g. Mon 30 Nov 2026 is in the
// November file). Also adds "YYYY_MM" to index.json if missing.
//
// Usage (run from the tools/ folder):
//   node generate_month.js                  -> next month, daily + weekly
//   node generate_month.js 2026-12          -> a specific month, daily + weekly
//   node generate_month.js 2026-12 --daily-only
//   node generate_month.js 2026-12 --weekly-only
//   node generate_month.js 2026-12 --force          -> overwrite existing files
//   node generate_month.js 2026-12 --count=5 --weekly-count=7   (numbers per puzzle, 1-7)

const puppeteer = require('puppeteer');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const args = process.argv.slice(2);
const force = args.includes('--force');
const dailyOnly = args.includes('--daily-only');
const weeklyOnly = args.includes('--weekly-only');
const numArg = (name, def) => {
  const a = args.find(x => x.startsWith(`--${name}=`));
  return a ? parseInt(a.split('=')[1], 10) : def;
};
const dailyCount = numArg('count', 5);
const weeklyCount = numArg('weekly-count', 7);
const monthArg = args.find(a => /^\d{4}-\d{2}$/.test(a));

let y, m;
if (monthArg) {
  [y, m] = monthArg.split('-').map(Number);
} else {
  const now = new Date();
  y = now.getUTCFullYear();
  m = now.getUTCMonth() + 2; // next month (getUTCMonth is 0-based)
  if (m > 12) { m = 1; y++; }
}
const okCount = n => n >= 1 && n <= 7;
if (m < 1 || m > 12 || !okCount(dailyCount) || !okCount(weeklyCount) || (dailyOnly && weeklyOnly)) {
  console.error('Bad arguments (month 1-12, counts 1-7, and not both --daily-only and --weekly-only).');
  process.exit(1);
}

const pad = n => String(n).padStart(2, '0');
const root = path.join(__dirname, '..');
const dir = path.join(root, 'puzzles', 'daily_puzzles');
const folder = `${y}_${pad(m)}`;
const dailyFile = path.join(dir, `${folder}_puzzles.json`);
const weeklyFile = path.join(dir, `${folder}_puzzles_weekly.json`);
const idxFile = path.join(dir, 'index.json');
const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();

// Every date in the month, and the subset that are Mondays (UTC avoids any
// timezone shifting; getUTCDay(): 0 = Sunday, 1 = Monday).
const allDates = [];
const mondays = [];
for (let d = 1; d <= daysInMonth; d++) {
  const ds = `${y}-${pad(m)}-${pad(d)}`;
  allDates.push(ds);
  if (new Date(Date.UTC(y, m - 1, d)).getUTCDay() === 1) mondays.push(ds);
}

const jobs = [];
if (!weeklyOnly) {
  if (fs.existsSync(dailyFile) && !force) console.log(`Daily file exists - skipping (use --force): ${dailyFile}`);
  else jobs.push({ kind: 'daily', file: dailyFile, dates: allDates, count: dailyCount });
}
if (!dailyOnly) {
  if (fs.existsSync(weeklyFile) && !force) console.log(`Weekly file exists - skipping (use --force): ${weeklyFile}`);
  else if (mondays.length === 0) console.log('No Mondays in this month - nothing to do for weekly.');
  else jobs.push({ kind: 'weekly', file: weeklyFile, dates: mondays, count: weeklyCount });
}
if (jobs.length === 0) { console.log('Nothing to generate.'); process.exit(0); }
if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

(async () => {
  // Prefer a browser already installed on this machine (avoids Puppeteer's
  // own Chrome download, which antivirus sometimes deletes on Windows).
  const candidates = [
    process.env.CHROME_PATH,
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  ].filter(Boolean);
  const executablePath = candidates.find(c => fs.existsSync(c));
  if (executablePath) console.log('Using browser: ' + executablePath);

  const browser = await puppeteer.launch({
    ...(executablePath ? { executablePath } : {}),
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
    protocolTimeout: 30 * 60 * 1000
  });
  try {
    const page = await browser.newPage();

    // Block everything except the local file (analytics, fonts, firebase...)
    await page.setRequestInterception(true);
    page.on('request', req => {
      if (req.url().startsWith('file:')) req.continue(); else req.abort();
    });
    page.on('pageerror', () => {}); // game code errors unrelated to generation

    const url = pathToFileURL(path.join(root, 'index.html')).href + '?dev=1';
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof generateUnlimitedPuzzle === 'function', { timeout: 30000 });

    for (const job of jobs) {
      console.log(`Generating ${job.dates.length} ${job.kind} puzzle(s) with ${job.count} numbers each...`);
      const puzzles = await page.evaluate((dates, count) => {
        const out = [];
        const seen = new Set();
        for (const date of dates) {
          let p = null;
          for (let i = 0; i < 20000 && !p; i++) {
            const cand = generateUnlimitedPuzzle(count);
            if (!cand) continue;
            const key = JSON.stringify(cand.edges); // no repeated layouts
            if (seen.has(key)) continue;
            seen.add(key);
            p = cand;
          }
          if (!p) throw new Error('Generation failed for ' + date);
          out.push({
            date,
            target: p.target,
            solution: p.solution,
            edges: p.edges,
            solutionEdges: p.solutionEdges
          });
        }
        return out;
      }, job.dates, job.count);

      fs.writeFileSync(job.file, JSON.stringify(puzzles));
      console.log(`Wrote ${puzzles.length} ${job.kind} puzzles to ${job.file}`);
      if (job.kind === 'weekly') console.log('  Weekly dates (Mondays): ' + job.dates.join(', '));
    }

    // Keep the archive index in sync
    let idx = [];
    if (fs.existsSync(idxFile)) idx = JSON.parse(fs.readFileSync(idxFile, 'utf8'));
    if (!idx.includes(folder)) {
      idx.push(folder);
      idx.sort();
      fs.writeFileSync(idxFile, JSON.stringify(idx, null, 2));
      console.log(`Added ${folder} to index.json`);
    }
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err); process.exit(1); });
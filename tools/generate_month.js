// Generates a month of NOdLE daily puzzles using the game's own generator
// (generateUnlimitedPuzzle in index.html) and writes
//   puzzles/daily_puzzles/YYYY_MM_puzzles.json
// then adds "YYYY_MM" to puzzles/daily_puzzles/index.json if missing.
//
// Usage (run from the tools/ folder):
//   node generate_month.js              -> next month
//   node generate_month.js 2026-12      -> a specific month
//   node generate_month.js 2026-12 --force   -> overwrite an existing file
//   node generate_month.js 2026-12 --count=6 -> numbers per puzzle (1-7, default 5)

const puppeteer = require('puppeteer');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const args = process.argv.slice(2);
const force = args.includes('--force');
const countArg = args.find(a => a.startsWith('--count='));
const count = countArg ? parseInt(countArg.split('=')[1], 10) : 5;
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
if (m < 1 || m > 12 || !(count >= 1 && count <= 7)) {
  console.error('Bad month or --count (must be 1-7).');
  process.exit(1);
}

const root = path.join(__dirname, '..');
const dir = path.join(root, 'puzzles', 'daily_puzzles');
const folder = `${y}_${String(m).padStart(2, '0')}`;
const outFile = path.join(dir, `${folder}_puzzles.json`);
const idxFile = path.join(dir, 'index.json');
const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();

if (fs.existsSync(outFile) && !force) {
  console.log(`${outFile} already exists - not overwriting (use --force to replace).`);
  process.exit(0);
}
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
    protocolTimeout: 10 * 60 * 1000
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

    const puzzles = await page.evaluate((y, m, daysInMonth, count) => {
      const out = [];
      const seen = new Set();
      for (let day = 1; day <= daysInMonth; day++) {
        let p = null;
        for (let i = 0; i < 5000 && !p; i++) {
          const cand = generateUnlimitedPuzzle(count);
          if (!cand) continue;
          // avoid repeating the exact same layout within the month
          const key = JSON.stringify(cand.edges);
          if (seen.has(key)) continue;
          seen.add(key);
          p = cand;
        }
        if (!p) throw new Error('Generation failed for day ' + day);
        out.push({
          date: `${y}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
          target: p.target,
          solution: p.solution,
          edges: p.edges,
          solutionEdges: p.solutionEdges
        });
      }
      return out;
    }, y, m, daysInMonth, count);

    fs.writeFileSync(outFile, JSON.stringify(puzzles));
    console.log(`Wrote ${puzzles.length} puzzles to ${outFile}`);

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
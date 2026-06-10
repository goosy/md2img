#!/usr/bin/env -S deno run --allow-all

import puppeteer from 'puppeteer';
import { marked } from 'marked';
import { resolve, dirname, basename, extname } from '@std/path';
import { exists } from '@std/fs';

// ─── Default Styles ───────────────────────────────────────────────────────────────

const DEFAULT_CSS = `
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto,
      "Helvetica Neue", Arial, "Noto Sans SC", "PingFang SC",
      "Microsoft YaHei", sans-serif;
    font-size: 16px;
    line-height: 1.75;
    color: #24292f;
    background: #ffffff;
    padding: 48px;
    max-width: 900px;
    margin: 0 auto;
  }
  
  h1, h2, h3, h4, h5, h6 {
    margin-top: 32px;
    margin-bottom: 16px;
    font-weight: 600;
    line-height: 1.25;
    color: #1f2328;
  }
  h1 { font-size: 2em; border-bottom: 1px solid #d0d7de; padding-bottom: 8px; margin-top: 0; }
  h2 { font-size: 1.5em; border-bottom: 1px solid #d0d7de; padding-bottom: 6px; }
  h3 { font-size: 1.25em; }
  h4 { font-size: 1em; }
  
  p { margin-bottom: 16px; }
  
  a { color: #0969da; text-decoration: none; }
  a:hover { text-decoration: underline; }
  
  strong { font-weight: 600; }
  em { font-style: italic; }
  
  code {
    font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas,
      "Liberation Mono", monospace;
    font-size: 85%;
    background: rgba(175, 184, 193, 0.2);
    padding: 2px 6px;
    border-radius: 6px;
  }
  
  pre {
    background: #f6f8fa;
    padding: 16px;
    border-radius: 8px;
    overflow-x: auto;
    margin-bottom: 16px;
  }
  pre code {
    background: transparent;
    padding: 0;
    font-size: 100%;
  }
  
  blockquote {
    border-left: 4px solid #d0d7de;
    padding-left: 16px;
    color: #656d76;
    margin-bottom: 16px;
  }
  
  ul, ol {
    padding-left: 24px;
    margin-bottom: 16px;
  }
  li { margin-bottom: 4px; }
  li > ul, li > ol { margin-top: 4px; margin-bottom: 4px; }
  
  hr {
    border: 0;
    height: 1px;
    background: #d0d7de;
    margin: 24px 0;
  }
  
  table {
    border-collapse: collapse;
    width: 100%;
    margin-bottom: 16px;
  }
  th, td {
    border: 1px solid #d0d7de;
    padding: 8px 12px;
    text-align: left;
  }
  th {
    background: #f6f8fa;
    font-weight: 600;
  }
  tr:nth-child(even) { background: #f6f8fa; }
  
  img { max-width: 100%; height: auto; border-radius: 6px; }
`;

// ─── Theme Presets ───────────────────────────────────────────────────────────────

const THEMES: Record<string, string> = {
  github: DEFAULT_CSS,
  dark: `
    body { background: #0d1117; color: #c9d1d9; }
    h1, h2, h3, h4, h5, h6 { color: #e6edf3; border-color: #30363d; }
    a { color: #58a6ff; }
    code { background: rgba(110, 118, 129, 0.4); }
    pre { background: #161b22; }
    blockquote { border-color: #30363d; color: #8b949e; }
    th { background: #161b22; }
    tr:nth-child(even) { background: #161b22; }
    table th, table td { border-color: #30363d; }
    hr { background: #30363d; }
  `,
  minimal: `
    body { font-family: Georgia, serif; padding: 60px; max-width: 700px; }
    h1, h2, h3 { font-family: -apple-system, sans-serif; }
    code, pre { font-family: monospace; background: #f5f5f5; }
    table { display: none; }
  `,
};

// ─── System Browser Detection ───────────────────────────────────────────────────────────

const CHROME_PATHS: Record<string, string[]> = {
  windows: [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    `${Deno.env.get('LOCALAPPDATA')}\\Google\\Chrome\\Application\\chrome.exe`,
    `${Deno.env.get('PROGRAMFILES')}\\Google\\Chrome\\Application\\chrome.exe`,
    `${Deno.env.get('PROGRAMFILES(X86)')}\\Google\\Chrome\\Application\\chrome.exe`,
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    `${Deno.env.get('LOCALAPPDATA')}\\Microsoft\\Edge\\Application\\msedge.exe`,
  ],
  darwin: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ],
  linux: [
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
    '/snap/bin/chromium',
  ],
};

async function findSystemBrowser(): Promise<string | null> {
  const platform = Deno.build.os;
  const paths = CHROME_PATHS[platform] || [];

  for (const path of paths) {
    if (!path) continue;
    try {
      const stat = await Deno.stat(path);
      if (stat.isFile) return path;
    } catch {
      // ignore errors
    }
  }

  return null;
}

// ─── CLI Argument Parsing ─────────────────────────────────────────────────────────────

interface CliArgs {
  input: string;
  output: string | null;
  width: number;
  theme: string;
  cssFile: string | null;
  fullPage: boolean;
  quality: number;
  format: 'png' | 'jpeg' | 'webp';
  help: boolean;
  version: boolean;
}

function parseArgs(args: string[]): CliArgs {
  const result: CliArgs = {
    input: '',
    output: null,
    width: 900,
    theme: 'github',
    cssFile: null,
    fullPage: true,
    quality: 90,
    format: 'png',
    help: false,
    version: false,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const next = args[i + 1];

    switch (arg) {
      case '-h':
      case '--help':
        result.help = true;
        break;
      case '-v':
      case '--version':
        result.version = true;
        break;
      case '-o':
      case '--output':
        result.output = next;
        i++;
        break;
      case '-w':
      case '--width':
        result.width = Number.parseInt(next, 10) || 900;
        i++;
        break;
      case '-t':
      case '--theme':
        result.theme = next || 'github';
        i++;
        break;
      case '-c':
      case '--css':
        result.cssFile = next;
        i++;
        break;
      case '--no-full-page':
        result.fullPage = false;
        break;
      case '-q':
      case '--quality':
        result.quality = Number.parseInt(next, 10) || 90;
        i++;
        break;
      case '-f':
      case '--format':
        result.format = (next as 'png' | 'jpeg' | 'webp') || 'png';
        i++;
        break;
      default:
        if (!arg.startsWith('-') && !result.input) {
          result.input = arg;
        }
    }
  }

  return result;
}

function showHelp(): void {
  console.log(`
md2img — Markdown to Image Converter

Usage:
  md2img <input.md> [options]

Options:
  -o, --output <file>     Output filename (auto-detected from input if omitted)
  -w, --width <number>    Viewport width in pixels (default: 900)
  -t, --theme <name>      Theme: github | dark | minimal (default: github)
  -c, --css <file>        Custom CSS file path
  --no-full-page          Disable full-page screenshot, use viewport height
  -f, --format <ext>      Output format: png | jpeg | webp (default: png)
  -q, --quality <number>  JPEG/WebP quality 0-100 (default: 90)
  -h, --help              Show this help
  -v, --version           Show version

Examples:
  md2img README.md
  md2img doc.md -o out.png -w 1200
  md2img note.md -t dark -f webp
  md2img report.md -c custom.css --no-full-page
`);
}

function showVersion(): void {
  console.log('md2img v1.0.0');
}

// ─── Core Logic ─────────────────────────────────────────────────────────────────

async function readInput(inputPath: string): Promise<string> {
  if (inputPath === '-') {
    const decoder = new TextDecoder();
    let result = '';
    for await (const chunk of Deno.stdin.readable) {
      result += decoder.decode(chunk, { stream: true });
    }
    return result;
  }
  const absolutePath = resolve(inputPath);

  if (!(await exists(absolutePath))) {
    throw new Error(`File not found: ${inputPath}`);
  }

  return await Deno.readTextFile(absolutePath);
}

function buildHtml(markdown: string, themeCss: string, customCss: string): string {
  const htmlContent = marked.parse(markdown, {
    gfm: true,
    breaks: false,
  });

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>${themeCss}</style>
  ${customCss ? `<style>${customCss}</style>` : ''}
</head>
<body>
  <article class="markdown-body">
    ${htmlContent}
  </article>
</body>
</html>`;
}

async function launchBrowser(): Promise<puppeteer.Browser> {
  const browserPath = await findSystemBrowser();

  if (!browserPath) {
    console.error(`
❌ No system browser found.

md2img requires Google Chrome or Microsoft Edge to be installed.
Please install one of them:
  • Google Chrome: https://www.google.com/chrome/
  • Microsoft Edge: https://www.microsoft.com/edge

Supported locations checked:
  Windows: %LOCALAPPDATA%\\Google\\Chrome, %PROGRAMFILES%\\Google\\Chrome, Edge
  macOS:   /Applications/Google Chrome.app, /Applications/Microsoft Edge.app
  Linux:   /usr/bin/google-chrome, /usr/bin/chromium, /usr/bin/microsoft-edge
`);
    Deno.exit(1);
  }

  console.log(`🔍 Using system browser: ${browserPath}`);

  return puppeteer.launch({
    headless: true,
    executablePath: browserPath,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
    ],
  });
}

async function renderToImage(
  html: string,
  outputPath: string,
  options: {
    width: number;
    fullPage: boolean;
    format: 'png' | 'jpeg' | 'webp';
    quality: number;
  },
): Promise<void> {
  const browser = await launchBrowser();

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: options.width, height: 800 });
    await page.setContent(html, { waitUntil: 'load' });
    await page.waitForNetworkIdle({ idleTime: 500, timeout: 30000 });

    await page.evaluateHandle('document.fonts.ready');

    const screenshotOptions: puppeteer.ScreenshotOptions = {
      path: outputPath,
      type: options.format,
      fullPage: options.fullPage,
    };

    if (options.format === 'jpeg' || options.format === 'webp') {
      screenshotOptions.quality = options.quality;
    }

    await page.screenshot(screenshotOptions);
  } finally {
    await browser.close();
  }
}

// ─── Main Entry ───────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  const args = parseArgs(Deno.args);

  if (args.help) {
    showHelp();
    Deno.exit(0);
  }

  if (args.version) {
    showVersion();
    Deno.exit(0);
  }

  if (!args.input) {
    console.error('Error: No input file specified.\n');
    showHelp();
    Deno.exit(1);
  }

  let outputPath: string;
  if (args.output) {
    outputPath = resolve(args.output);
  } else if (args.input === '-') {
    outputPath = resolve('output.png');
  } else {
    const base = basename(args.input, extname(args.input));
    outputPath = resolve(`${base}.${args.format}`);
  }

  const outputDir = dirname(outputPath);
  if (outputDir && outputDir !== '.' && !(await exists(outputDir))) {
    await Deno.mkdir(outputDir, { recursive: true });
  }

  let customCss = '';
  if (args.cssFile) {
    const cssPath = resolve(args.cssFile);
    customCss = await Deno.readTextFile(cssPath);
  }

  const themeCss = THEMES[args.theme] || THEMES.github;

  try {
    console.log(`📄 Reading: ${args.input}`);
    const markdown = await readInput(args.input);

    console.log(`🎨 Theme: ${args.theme}`);
    const html = buildHtml(markdown, themeCss, customCss);

    console.log(`📸 Rendering (${args.width}px width)...`);
    await renderToImage(html, outputPath, {
      width: args.width,
      fullPage: args.fullPage,
      format: args.format,
      quality: args.quality,
    });

    const stat = await Deno.stat(outputPath);
    const sizeKb = (stat.size / 1024).toFixed(1);

    console.log(`✅ Output: ${outputPath} (${sizeKb} KB)`);
  } catch (err) {
    console.error(`❌ Error: ${(err as Error).message}`);
    Deno.exit(1);
  }
}

if (import.meta.main) {
  main();
}

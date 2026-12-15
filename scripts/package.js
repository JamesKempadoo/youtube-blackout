'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const INCLUDE_PATHS = ['manifest.json', 'icons', 'src', 'popup'];

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const version = manifest.version || '1.0.0';

function copyRecursive(src, dest) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

function zipDirectory(sourceDir, outFile) {
  if (fs.existsSync(outFile)) fs.unlinkSync(outFile);
  if (process.platform === 'win32') {
    const escapedSrc = sourceDir.replace(/'/g, "''");
    const escapedOut = outFile.replace(/'/g, "''");
    const psScript = [
      'Add-Type -AssemblyName System.IO.Compression',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem',
      `$src = '${escapedSrc}'`,
      `$out = '${escapedOut}'`,
      '$zip = [System.IO.Compression.ZipFile]::Open($out, [System.IO.Compression.ZipArchiveMode]::Create)',
      'try {',
      '  Get-ChildItem -Path $src -Recurse -File | ForEach-Object {',
      '    $rel = $_.FullName.Substring($src.Length + 1).Replace("\\", "/")',
      '    [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $rel, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null',
      '  }',
      '} finally { $zip.Dispose() }'
    ].join('; ');
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], {
      stdio: 'inherit'
    });
  } else {
    execFileSync('zip', ['-r', '-q', outFile, '.'], { cwd: sourceDir, stdio: 'inherit' });
  }
}

function buildTarget(targetName, ext, transformManifest) {
  const stageDir = path.join(DIST, `.stage-${targetName}`);
  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.mkdirSync(stageDir, { recursive: true });

  try {
    for (const rel of INCLUDE_PATHS) {
      copyRecursive(path.join(ROOT, rel), path.join(stageDir, rel));
    }

    if (transformManifest) {
      const targetManifest = transformManifest(structuredClone(manifest));
      fs.writeFileSync(path.join(stageDir, 'manifest.json'), JSON.stringify(targetManifest, null, 2) + '\n');
    }

    const outFile = path.join(DIST, `youtube-blackout-v${version}-${targetName}.${ext}`);
    zipDirectory(stageDir, outFile);
    const sizeKb = (fs.statSync(outFile).size / 1024).toFixed(1);
    console.log(`Built ${path.relative(ROOT, outFile)} (${sizeKb} KB)`);
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

fs.mkdirSync(DIST, { recursive: true });

buildTarget('chrome', 'zip', (m) => {
  delete m.browser_specific_settings;
  return m;
});

buildTarget('firefox', 'xpi');

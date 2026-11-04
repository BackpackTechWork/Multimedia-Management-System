const { execFileSync } = require('child_process');
require('dotenv').config();

async function main() {
  let failures = 0;
  for (const [name, check] of [
    ['Video processing (FFmpeg)', () => {
      const executable = process.env.FFMPEG_PATH || require('ffmpeg-static');
      const version = execFileSync(executable, ['-version'], {
        windowsHide: true, timeout: 15000, encoding: 'utf8'
      }).split(/\r?\n/)[0];
      return version;
    }],
    ['Image processing (sharp)', async () => {
      const sharp = require('sharp');
      await sharp({ create: { width: 2, height: 2, channels: 3, background: '#ffffff' } }).jpeg().toBuffer();
      return `sharp ${sharp.versions.sharp}`;
    }],
    ['Password processing (bcrypt)', async () => {
      const bcrypt = require('bcrypt');
      const hash = await bcrypt.hash('runtime-check', 4);
      if (!await bcrypt.compare('runtime-check', hash)) throw new Error('Password check failed');
      return 'native module works';
    }]
  ]) {
    try { console.log(`OK: ${name}: ${await check()}`); }
    catch (error) {
      failures++;
      console.error(`FAILED: ${name}: ${error.code || error.message}`);
    }
  }
  if (failures) {
    console.error('From this project folder, approve and rebuild the required setup scripts:');
    console.error('npm approve-scripts ffmpeg-static sharp bcrypt');
    console.error('npm rebuild ffmpeg-static sharp bcrypt --foreground-scripts');
    process.exitCode = 1;
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });

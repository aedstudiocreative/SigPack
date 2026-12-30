import fs from 'fs';
import path from 'path';
import sharp from 'sharp';

const ICON_SRC = path.resolve('src/assets/images/sigpack_app_icon_1797718820994.jpg');
const SPLASH_SRC = path.resolve('src/assets/images/sigpack_splash_screen_1797718821341.jpg');
const RES_DIR = path.resolve('android/app/src/main/res');
const BG_COLOR = '#0B1120';

if (!fs.existsSync(ICON_SRC)) {
  throw new Error(`Icon source tidak ditemukan: ${ICON_SRC}`);
}
if (!fs.existsSync(SPLASH_SRC)) {
  throw new Error(`Splash source tidak ditemukan: ${SPLASH_SRC}`);
}
if (!fs.existsSync(RES_DIR)) {
  throw new Error(`Direktori Android res tidak ditemukan: ${RES_DIR}`);
}

const mipmapSizes = [
  { folder: 'mipmap-mdpi', icon: 48, fg: 108 },
  { folder: 'mipmap-hdpi', icon: 72, fg: 162 },
  { folder: 'mipmap-xhdpi', icon: 96, fg: 216 },
  { folder: 'mipmap-xxhdpi', icon: 144, fg: 324 },
  { folder: 'mipmap-xxxhdpi', icon: 192, fg: 432 },
];

const splashSizes = [
  { folder: 'drawable', width: 720, height: 1280, fit: 'cover' },
  { folder: 'drawable-port-mdpi', width: 320, height: 480, fit: 'cover' },
  { folder: 'drawable-port-hdpi', width: 480, height: 800, fit: 'cover' },
  { folder: 'drawable-port-xhdpi', width: 720, height: 1280, fit: 'cover' },
  { folder: 'drawable-port-xxhdpi', width: 960, height: 1600, fit: 'cover' },
  { folder: 'drawable-port-xxxhdpi', width: 1280, height: 1920, fit: 'cover' },
  { folder: 'drawable-land-mdpi', width: 480, height: 320, fit: 'contain' },
  { folder: 'drawable-land-hdpi', width: 800, height: 480, fit: 'contain' },
  { folder: 'drawable-land-xhdpi', width: 1280, height: 720, fit: 'contain' },
  { folder: 'drawable-land-xxhdpi', width: 1600, height: 960, fit: 'contain' },
  { folder: 'drawable-land-xxxhdpi', width: 1920, height: 1280, fit: 'contain' },
];

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

async function generateIcons() {
  for (const { folder, icon, fg } of mipmapSizes) {
    const outDir = path.join(RES_DIR, folder);
    ensureDir(outDir);

    // Square launcher icon
    await sharp(ICON_SRC)
      .resize(icon, icon, { fit: 'cover', position: 'center' })
      .png()
      .toFile(path.join(outDir, 'ic_launcher.png'));

    // Round launcher icon with crisp circular mask
    const circleMask = Buffer.from(
      `<svg width="${icon}" height="${icon}"><circle cx="${icon / 2}" cy="${icon / 2}" r="${icon / 2}" fill="#ffffff"/></svg>`
    );
    await sharp(ICON_SRC)
      .resize(icon, icon, { fit: 'cover', position: 'center' })
      .composite([{ input: circleMask, blend: 'dest-in' }])
      .png()
      .toFile(path.join(outDir, 'ic_launcher_round.png'));

    // Adaptive icon foreground (safe-zone 68% centered on matching #0B1120 background)
    const innerSize = Math.round(fg * 0.68);
    const innerBuffer = await sharp(ICON_SRC)
      .resize(innerSize, innerSize, { fit: 'cover', position: 'center' })
      .png()
      .toBuffer();

    await sharp({
      create: {
        width: fg,
        height: fg,
        channels: 4,
        background: BG_COLOR,
      },
    })
      .composite([{ input: innerBuffer, gravity: 'center' }])
      .png()
      .toFile(path.join(outDir, 'ic_launcher_foreground.png'));
  }

  // Ensure adaptive icon background matches SigPack dark theme (#0B1120)
  const valuesDir = path.join(RES_DIR, 'values');
  ensureDir(valuesDir);
  fs.writeFileSync(
    path.join(valuesDir, 'ic_launcher_background.xml'),
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${BG_COLOR}</color>\n</resources>\n`,
    'utf-8'
  );
}

async function generateSplashes() {
  for (const { folder, width, height, fit } of splashSizes) {
    const outDir = path.join(RES_DIR, folder);
    ensureDir(outDir);

    await sharp(SPLASH_SRC)
      .resize(width, height, {
        fit,
        position: 'center',
        background: BG_COLOR,
      })
      .png()
      .toFile(path.join(outDir, 'splash.png'));
  }

  // Android 12+ (API 31+) SplashScreen API icon: 288x288 transparent canvas,
  // icon safely fitted inside the central 192px circle (no cropping).
  const drawableDir = path.join(RES_DIR, 'drawable');
  ensureDir(drawableDir);
  const iconInner = 168;
  const roundedMask = Buffer.from(
    `<svg width="${iconInner}" height="${iconInner}"><rect x="0" y="0" width="${iconInner}" height="${iconInner}" rx="34" ry="34" fill="#ffffff"/></svg>`
  );
  const innerBuf = await sharp(ICON_SRC)
    .resize(iconInner, iconInner, { fit: 'cover', position: 'center' })
    .composite([{ input: roundedMask, blend: 'dest-in' }])
    .png()
    .toBuffer();

  await sharp({
    create: {
      width: 288,
      height: 288,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .composite([{ input: innerBuf, gravity: 'center' }])
    .png()
    .toFile(path.join(drawableDir, 'splash_icon.png'));
}

function configureSplashThemes() {
  const valuesDir = path.join(RES_DIR, 'values');
  ensureDir(valuesDir);

  const launchStyleBlock = [
    '    <style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">',
    '        <item name="windowSplashScreenBackground">@color/splash_background</item>',
    '        <item name="windowSplashScreenAnimatedIcon">@drawable/splash_icon</item>',
    '        <item name="windowSplashScreenIconBackgroundColor">@color/splash_background</item>',
    '        <item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>',
    '        <item name="android:background">@drawable/splash</item>',
    '    </style>',
  ].join('\n');

  const colorsPath = path.join(valuesDir, 'splash_colors.xml');
  fs.writeFileSync(
    colorsPath,
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="splash_background">${BG_COLOR}</color>\n</resources>\n`,
    'utf-8'
  );

  const stylesPath = path.join(valuesDir, 'styles.xml');
  if (fs.existsSync(stylesPath)) {
    let xml = fs.readFileSync(stylesPath, 'utf-8');
    const styleRegex = /[ \t]*<style name="AppTheme\.NoActionBarLaunch"[\s\S]*?<\/style>/;
    if (styleRegex.test(xml)) {
      xml = xml.replace(styleRegex, launchStyleBlock);
    } else if (xml.includes('</resources>')) {
      xml = xml.replace('</resources>', `${launchStyleBlock}\n</resources>`);
    }
    fs.writeFileSync(stylesPath, xml, 'utf-8');
  }

  // Android 12+ (API 31-36+) explicit SplashScreen theme overrides
  const valuesV31Dir = path.join(RES_DIR, 'values-v31');
  ensureDir(valuesV31Dir);
  const v31Xml = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme.NoActionBarLaunch" parent="Theme.SplashScreen">
        <item name="windowSplashScreenBackground">@color/splash_background</item>
        <item name="windowSplashScreenAnimatedIcon">@drawable/splash_icon</item>
        <item name="windowSplashScreenIconBackgroundColor">@color/splash_background</item>
        <item name="postSplashScreenTheme">@style/AppTheme.NoActionBar</item>
        <item name="android:windowSplashScreenBackground">@color/splash_background</item>
        <item name="android:windowSplashScreenAnimatedIcon">@drawable/splash_icon</item>
        <item name="android:windowSplashScreenIconBackgroundColor">@color/splash_background</item>
        <item name="android:windowBackground">@drawable/splash</item>
    </style>
</resources>
`;
  fs.writeFileSync(path.join(valuesV31Dir, 'styles.xml'), v31Xml, 'utf-8');
}

await generateIcons();
await generateSplashes();
configureSplashThemes();
console.log('Berhasil menghasilkan seluruh aset icon, splash, dan tema SplashScreen Android.');

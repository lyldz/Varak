const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const ROOT = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const workflow = read('.github/workflows/android.yml');
const version = require('../version.json');
const app = read('app.js');
const worker = read('android/app/src/main/java/io/github/lyldz/varak/UpdateCheckWorker.java');
const coreJava = read('android/app/src/main/java/io/github/lyldz/varak/UpdateCheckCore.java');
const main = read('android/app/src/main/java/io/github/lyldz/varak/MainActivity.java');
const notifications = read('android/app/src/main/java/io/github/lyldz/varak/VarakNotifications.java');
const updateCore = read('update-core.js');

test('yayın manifesti versionCode/versionName/version/apkUrl alanlarını taşır ve sürümle eşleşir', () => {
  assert.ok(Number.isInteger(version.versionCode) && version.versionCode > 0, 'sayısal versionCode olmalı');
  assert.equal(version.versionName, version.version, 'versionName ve geriye uyumlu version aynı olmalı');
  assert.equal(version.versionName, /versionName "([^"]+)"/.exec(read('android/app/build.gradle'))[1]);
  assert.equal(version.versionName, /const APP_VERSION = '([^']+)'/.exec(app)[1]);
  assert.equal(path.basename(new URL(version.apkUrl).pathname), `Varak-v${version.version}.apk`);
  assert.match(version.apkUrl, /^https:\/\/github\.com\/lyldz\/Varak\/releases\/download\/android-latest\//);
  assert.ok(Array.isArray(version.notes) && version.notes.length > 0);
});

test('release iş akışı önce sürüme özgü APK yükleyip erişilebilirliği doğrular, sonra manifesti günceller', () => {
  const uploadIdx = workflow.indexOf("- name: Release'e yükle");
  const verifyIdx = workflow.indexOf('- name: APK erişilebilirliğini doğrula');
  const manifestIdx = workflow.indexOf('- name: version.json manifestini güncelle');
  assert.ok(uploadIdx > 0 && verifyIdx > uploadIdx, 'APK yükleme doğrulamadan önce olmalı');
  assert.ok(manifestIdx > verifyIdx, 'manifest güncelleme APK doğrulamasından sonra olmalı');

  const upload = workflow.slice(uploadIdx, verifyIdx);
  assert.match(upload, /Varak-v\$\{\{\s*steps\.ver\.outputs\.ver\s*\}\}\.apk/);
  assert.match(upload, /^\s*Varak\.apk\s*$/m, 'geriye uyum için Varak.apk korunmalı');

  const verify = workflow.slice(verifyIdx, manifestIdx);
  assert.match(verify, /steps\.ver\.outputs\.apk_url/);
  assert.match(verify, /curl -fsSL --range 0-0 -o \/dev\/null "\$APK_URL"/);
  assert.match(verify, /Varak\.apk erişilebilir/);

  const manifestStep = workflow.slice(manifestIdx);
  assert.match(manifestStep, /android\/app\/build\/outputs\/apk\/release\/output-metadata\.json/, 'gerçek APK versionCode/versionName metadata dosyasından okunmalı');
  assert.match(manifestStep, /versionCode:\s*el\.versionCode/);
  assert.match(manifestStep, /versionName,/);
  assert.match(manifestStep, /version:\s*versionName/, 'eski istemciler için version alanı korunmalı');
  assert.match(manifestStep, /apkUrl,/);
  assert.match(manifestStep, /notes/);
  assert.match(manifestStep, /git push origin HEAD:main/);
  assert.match(manifestStep, /\[skip ci\]/, 'manifest commiti release döngüsü başlatmamalı');
  assert.match(manifestStep, /endsWith\(`\/Varak-v\$\{versionName\}\.apk`\)/, 'APK adresi sürüme özgü olmalı');
  assert.doesNotMatch(workflow, /published_at|publishedAt|created_at|createdAt|updated_at|updatedAt/);
});

test('Android arka plan işçisi sayısal versionCode, ETag/304, kayıtlı sonuç ve tekilleştirilmiş bildirim kullanır', () => {
  assert.match(coreJava, /UPD_URL = "https:\/\/raw\.githubusercontent\.com\/lyldz\/Varak\/main\/version\.json"/);
  assert.match(coreJava, /ALLOWED_APK_PREFIX = "https:\/\/github\.com\/lyldz\/Varak\/releases\/download\/"/);
  assert.match(coreJava, /PREFS_NAME = "varak_update_prefs"/);
  assert.match(coreJava, /KEY_LAST_NOTIFIED_CODE = "last_notified_version_code"/);
  assert.match(coreJava, /shouldNotify\(/);
  assert.match(coreJava, /remoteVersionCode > installedVersionCode/);
  assert.match(coreJava, /remoteVersionCode <= lastNotifiedCode/);

  assert.match(worker, /If-None-Match/);
  assert.match(worker, /HTTP_NOT_MODIFIED/);
  assert.match(worker, /KEY_CACHED_MANIFEST/);
  assert.match(worker, /checkedAt/);
  assert.match(worker, /attemptedAt/);
  assert.match(worker, /last_result_json|KEY_LAST_RESULT/);
  assert.match(worker, /UpdateCheckCore\.SOURCE_WORKER/);
  assert.match(worker, /getInstalledVersionCode/);
  assert.match(worker, /shouldNotify\(/);
  assert.match(worker, /VarakNotifications\.canPost\(ctx\)/);
  assert.match(worker, /VarakNotifications\.showUpdateAvailable/);
  assert.match(worker, /Result\.retry\(\)/);
  assert.match(worker, /"versionCode"/);
  assert.match(worker, /"versionName"/);
  assert.doesNotMatch(worker, /publishedAt|createdAt|updatedAt|published_at|created_at|updated_at/);
  assert.doesNotMatch(updateCore, /publishedAt|createdAt|updatedAt|published_at|created_at|updated_at/);
});

test('uygulama köprüsü aynı versionCode ve sonuç kaydını paylaşır; iş adı, kanal ve indirme uç noktası korunur', () => {
  assert.match(main, /@JavascriptInterface public int getVersionCode\(\)/);
  assert.match(main, /@JavascriptInterface public String getUpdateResult\(\)/);
  assert.match(main, /@JavascriptInterface public boolean saveUpdateResult\(String json\)/);
  assert.doesNotMatch(main, /notifyUpdateAvailable/, 'ön planda sistem bildirimi üretilmemeli');
  assert.match(main, /enqueueUniquePeriodicWork\(\s*"varak_update_check"/);
  assert.match(main, /cancelUniqueWork\("varak_update_check"\)/);
  assert.match(main, /path\.startsWith\("\/lyldz\/Varak\/releases\/download\/"\)/);
  assert.match(main, /"objects\.githubusercontent\.com"/);
  assert.match(main, /"release-assets\.githubusercontent\.com"/);
  assert.match(notifications, /CH_UPDATES = "varak_updates"/);
  assert.match(notifications, /showUpdateAvailable/);
  assert.match(app, /getVersionCode\?\./);
  assert.match(app, /getUpdateResult\?\./);
  assert.match(app, /saveUpdateResult\?\./);
  assert.match(app, /cache: 'no-cache'/);
  assert.match(app, /r\.status === 304/);
  assert.match(app, /error: kind/);
});

test('yeni ortak güncelleme modülü PWA/CI listelerine eklenir ve sw önbellek revizyonu artırılır', () => {
  for (const file of ['index.html', 'scripts/build-www.js', 'sw.js', '.github/workflows/android.yml']) {
    assert.match(read(file), /update-core\.js/, file);
  }
  const sw = read('sw.js');
  assert.match(sw, /const CACHE = 'varak-v108-08-pwa3'/);
  assert.match(read('index.html'), /<script src="update-core\.js\?v=1"><\/script>/);
  assert.ok(fs.existsSync(path.join(ROOT, 'android/app/src/test/java/io/github/lyldz/varak/UpdateCheckCoreTest.java')));
});

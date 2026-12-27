const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');

const read = path => readFileSync(join(__dirname, '..', path), 'utf8');
const app = 'android/app';
const rules = read(app + '/proguard-rules.pro').replace(/^\s*#.*$/gm, '');
const manifest = read(app + '/src/main/AndroidManifest.xml');
const packageName = 'io.github.lyldz.varak';

function assertKept(name, kind = 'class') {
  assert.ok(rules.includes('-keep ' + kind + ' ' + name + ' { *; }'), 'Eksik keep kuralı: ' + name);
}

test('Android release, imzalama ile birlikte R8 optimizasyonu ve kaynak küçültme kullanır', () => {
  const gradle = read(app + '/build.gradle');
  const buildTypes = gradle.slice(gradle.indexOf('buildTypes {'));
  const release = buildTypes.match(/^\s*release\s*\{([^}]*)\}/m)?.[1] ?? '';
  assert.match(release, /^\s*signingConfig\s+signingConfigs\.release\s*$/m);
  assert.match(release, /^\s*minifyEnabled\s+true\s*$/m);
  assert.match(release, /^\s*shrinkResources\s+true\s*$/m);
  assert.match(release, /proguardFiles\s+getDefaultProguardFile\('proguard-android-optimize\.txt'\),\s*'proguard-rules\.pro'/);
});

test('R8, WebView ve Capacitor giriş noktalarını ve iz satırlarını korur', () => {
  assert.match(rules, /-keepclassmembers\s+class\s+\*\s*\{\s*@android\.webkit\.JavascriptInterface\s+<methods>;\s*\}/);
  assert.match(rules, /^-keepattributes\s+[^\n]*\bRuntimeVisibleAnnotations\b[^\n]*$/m);
  assert.match(rules, /^-keepattributes\s+[^\n]*\bSourceFile\b[^\n]*\bLineNumberTable\b/m);
  assertKept('com.getcapacitor.**');
  assertKept('*', '@com.getcapacitor.annotation.CapacitorPlugin class');
  for (const name of ['MainActivity', 'MainActivity$Native', 'TtsPlaybackBridge']) {
    assertKept(packageName + '.' + name);
  }
});

test('R8, manifest bileşenlerini, TTS alıcılarını ve kayıtlı WorkManager işlerini korur', () => {
  const components = [...manifest.matchAll(/<(?:activity|service|receiver|provider)\b[^>]*\bandroid:name="([^"]+)"/g)]
    .map(([, name]) => name.startsWith('.') ? packageName + name : name);
  for (const name of ['MainActivity', 'TtsPlaybackService', 'TtsPlaybackService$ButtonReceiver']) {
    assert.ok(components.includes(packageName + '.' + name), 'Eksik manifest bileşeni: ' + name);
  }
  assert.ok(components.includes('androidx.core.content.FileProvider'));
  for (const component of components) assertKept(component);
  for (const name of ['VarakNotifications', 'ReadingReminderWorker', 'UpdateCheckWorker']) {
    assertKept(packageName + '.' + name);
  }
  assert.ok(rules.includes('-keep class ' + packageName + '.TtsPlaybackService$* extends android.content.BroadcastReceiver { *; }'));
});

test('Android CI iki secret ve SHA-256 sertifika eşleşmesi olmadan imza ayarını yazmaz', () => {
  const workflow = read('.github/workflows/android.yml');
  const signing = workflow.match(/- name: İmza anahtarı[^\n]*\n([\s\S]+?)(?=^      - )/m)?.[1] ?? '';
  assert.match(signing, /KS_B64:\s*\$\{\{\s*secrets\.ANDROID_KEYSTORE_B64\s*\}\}/);
  assert.match(signing, /KS_PASS:\s*\$\{\{\s*secrets\.ANDROID_KEYSTORE_PASSWORD\s*\}\}/);
  assert.match(signing, /^\s*KS_SHA256:\s+[a-f0-9]{64}\s*$/m);
  assert.match(signing, /if \[ -z "\$KS_B64" \] \|\| \[ -z "\$KS_PASS" \]; then\n[^]*?exit 1\n\s*fi/);
  assert.match(signing, /"\$KS_B64" \| base64 -d > android\/app\/keystore\/varak\.jks/);
  assert.match(signing, /keytool -exportcert .* -alias varak -storepass:env KS_PASS -file "\$CERT"/);
  assert.match(signing, /GOT=\$\(sha256sum "\$CERT" \| [^\n]+\)\n\s*if \[ "\$GOT" != "\$KS_SHA256" \]; then\n[^]*?exit 1\n\s*fi\n\s*printf .* > android\/app\/keystore\.properties/);
  assert.doesNotMatch(workflow, /\b(?:actions\/cache@|keytool -genkey(?:pair)?\b)/);
});

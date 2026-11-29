#!/usr/bin/env node
// Cross-platform Android helper (Windows, Linux, macOS). No dependencies beyond Node itself.
//
//   node scripts/android.mjs doctor            check Node, JDK, Android SDK, node_modules; repair local.properties
//   node scripts/android.mjs gradle <task...>  run the Gradle wrapper in android/ (gradlew.bat or ./gradlew)
//   node scripts/android.mjs apk [--clean]     full debug build: npm install if needed → build → cap sync →
//                                              assembleDebug → builds/scribedeck-debug.apk
//
// The npm scripts android:doctor / android:debug / android:install / android:release / android:apk wrap these.

import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, statSync, mkdirSync, copyFileSync, rmSync, chmodSync, readdirSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'

const IS_WIN = process.platform === 'win32'
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const ANDROID = join(ROOT, 'android')
const LOCAL_PROPS = join(ANDROID, 'local.properties')
const APK_SOURCE = join(ANDROID, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk')
const APK_TARGET = join(ROOT, 'builds', 'scribedeck-debug.apk')
const MIN_NODE = 20
const MIN_JDK = 21

const color = (code) => (s) => (process.stdout.isTTY ? `\x1b[${code}m${s}\x1b[0m` : s)
const bold = color('1'), red = color('31'), green = color('32'), yellow = color('33'), blue = color('34')
const step = (s) => console.log(`\n${blue(bold('==> ' + s))}`)
const ok = (s) => console.log(`  ${green('✔')} ${s}`)
const warn = (s) => console.log(`  ${yellow('!')} ${s}`)
const bad = (s) => console.log(`  ${red('✖')} ${s}`)
const fail = (s) => { console.error(`\n${red(bold('✖ ' + s))}`); process.exit(1) }

// Windows needs a shell to run .bat/.cmd files (npm, npx, gradlew.bat) since Node's CVE-2024-27980 fix.
// With a shell, pass one command string (args here are fixed task names / flags) to avoid Node's DEP0190 warning.
const spawnArgs = (cmd, args) => (IS_WIN ? [[cmd, ...args].join(' '), []] : [cmd, args])

function run(cmd, args, opts = {}) {
  const r = spawnSync(...spawnArgs(cmd, args), { stdio: 'inherit', shell: IS_WIN, cwd: ROOT, ...opts })
  if (r.error) fail(`Could not start "${cmd}": ${r.error.message}`)
  if (r.status !== 0) fail(`"${[cmd, ...args].join(' ')}" exited with code ${r.status}`)
}

function capture(cmd, args) {
  const r = spawnSync(...spawnArgs(cmd, args), { encoding: 'utf8', shell: IS_WIN })
  if (r.error || r.status !== 0) return null
  return `${r.stdout || ''}${r.stderr || ''}`.trim()
}

// ---------- project requirements (read from Gradle files so they never drift) ----------
function gradleExt(name) {
  const text = readFileSync(join(ANDROID, 'variables.gradle'), 'utf8')
  const m = text.match(new RegExp(`${name}\\s*=\\s*['"]?([\\w.]+)`))
  return m ? m[1] : null
}

// ---------- local.properties ----------
function readSdkDirFromLocalProps() {
  if (!existsSync(LOCAL_PROPS)) return null
  const line = readFileSync(LOCAL_PROPS, 'utf8').split(/\r?\n/).find((l) => l.startsWith('sdk.dir='))
  if (!line) return null
  // Java .properties escaping: "C\:\\Users\\..." → "C:\Users\..."
  return line.slice('sdk.dir='.length).trim().replace(/\\(.)/g, '$1')
}

function writeLocalProps(sdkDir) {
  const escaped = sdkDir.replace(/\\/g, '\\\\').replace(/:/g, '\\:')
  writeFileSync(LOCAL_PROPS, `sdk.dir=${escaped}\n`)
}

function defaultSdkLocations() {
  const home = homedir()
  if (IS_WIN) return [join(process.env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Android', 'Sdk'), 'C:\\Android\\Sdk']
  if (process.platform === 'darwin') return [join(home, 'Library', 'Android', 'sdk')]
  return [join(home, 'Android', 'Sdk'), '/opt/android-sdk', '/usr/lib/android-sdk']
}

/** Finds a usable SDK and makes local.properties point at it. Returns the SDK path or null. */
function resolveSdk({ quiet = false } = {}) {
  const fromProps = readSdkDirFromLocalProps()
  const candidates = [
    ['ANDROID_HOME', process.env.ANDROID_HOME],
    ['ANDROID_SDK_ROOT', process.env.ANDROID_SDK_ROOT],
    ['android/local.properties', fromProps],
    ...defaultSdkLocations().map((p) => ['default location', p]),
  ].filter(([, p]) => p)

  const found = candidates.find(([, p]) => existsSync(p))
  if (!found) {
    if (!quiet) {
      bad('Android SDK not found. Looked in:')
      for (const [src, p] of candidates) console.log(`      ${p}  (${src})`)
    }
    return null
  }
  const [source, sdk] = found
  if (!quiet) ok(`Android SDK: ${sdk}  (from ${source})`)
  if (fromProps !== sdk) {
    writeLocalProps(sdk)
    if (!quiet) ok(`android/local.properties ${fromProps ? `updated (was ${fromProps})` : 'created'}`)
  }
  return sdk
}

// ---------- node_modules ----------
function nodeModulesState() {
  const nm = join(ROOT, 'node_modules')
  if (!existsSync(nm)) return 'missing'
  // Native packages are per-OS: a node_modules copied from another OS has e.g. @esbuild/linux-x64 only.
  const esbuildDir = join(nm, '@esbuild')
  if (existsSync(esbuildDir)) {
    const want = `${process.platform}-${process.arch}`
    if (!readdirSync(esbuildDir).includes(want)) return `wrong-platform (has ${readdirSync(esbuildDir).join(', ')}, needs ${want})`
  }
  const lock = join(ROOT, 'package-lock.json')
  const installed = join(nm, '.package-lock.json')
  if (existsSync(lock) && (!existsSync(installed) || statSync(lock).mtimeMs > statSync(installed).mtimeMs)) return 'stale'
  return 'ok'
}

function ensureDependencies() {
  const state = nodeModulesState()
  if (state === 'ok') return ok('node_modules is up to date')
  warn(`node_modules: ${state} — running npm ci`)
  run('npm', ['ci'])
}

// ---------- doctor ----------
function javaInfo() {
  const javaHome = process.env.JAVA_HOME
  const bin = javaHome && existsSync(join(javaHome, 'bin', IS_WIN ? 'java.exe' : 'java')) ? join(javaHome, 'bin', 'java') : 'java'
  const out = capture(IS_WIN && bin !== 'java' ? `"${bin}"` : bin, ['-version'])
  if (!out) return null
  const m = out.match(/version "(\d+)(?:\.(\d+))?/)
  const major = m ? (m[1] === '1' ? Number(m[2]) : Number(m[1])) : NaN
  return { bin, major, line: out.split(/\r?\n/)[0] }
}

function doctor() {
  let problems = 0
  step('Toolchain')
  const nodeMajor = Number(process.versions.node.split('.')[0])
  if (nodeMajor >= MIN_NODE) ok(`node ${process.version}`)
  else { bad(`node ${process.version} — need ${MIN_NODE}+ (22 LTS recommended)`); problems++ }

  const npmV = capture('npm', ['-v'])
  npmV ? ok(`npm ${npmV}`) : (bad('npm not found on PATH'), problems++)

  const gitV = capture('git', ['--version'])
  gitV ? ok(gitV) : warn('git not found on PATH (not needed to build)')

  const java = javaInfo()
  if (!java) { bad(`No JDK found — install JDK ${MIN_JDK} and set JAVA_HOME`); problems++ }
  else if (!(java.major >= MIN_JDK)) { bad(`${java.line} — Capacitor 7 needs JDK ${MIN_JDK}+`); problems++ }
  else ok(`${java.line}${process.env.JAVA_HOME ? `  (JAVA_HOME=${process.env.JAVA_HOME})` : '  (JAVA_HOME not set; using PATH)'}`)

  step('Android SDK')
  const sdk = resolveSdk()
  if (!sdk) problems++
  else {
    const buildTools = gradleExt('buildToolsVersion')
    const compileSdk = gradleExt('compileSdkVersion')
    const checks = [
      [`platforms/android-${compileSdk}`, `SDK Platform API ${compileSdk}`],
      [`build-tools/${buildTools}`, `Build-Tools ${buildTools}`],
      [`platform-tools/adb${IS_WIN ? '.exe' : ''}`, 'Platform-Tools (adb)'],
    ]
    for (const [rel, label] of checks) {
      if (existsSync(join(sdk, rel))) ok(label)
      else { bad(`${label} missing (${join(sdk, rel)}) — install it in Android Studio → SDK Manager`); problems++ }
    }
    if (!process.env.ANDROID_HOME && !process.env.ANDROID_SDK_ROOT) warn('ANDROID_HOME is not set (Gradle works via local.properties; set it for adb/sdkmanager convenience)')
  }

  step('Project')
  const state = nodeModulesState()
  state === 'ok' ? ok('node_modules is up to date') : (bad(`node_modules: ${state} — run: npm ci`), problems++)
  existsSync(join(ANDROID, IS_WIN ? 'gradlew.bat' : 'gradlew')) ? ok('Gradle wrapper present') : (bad('Gradle wrapper missing'), problems++)
  existsSync(join(ANDROID, 'keystore.properties')) ? ok('Release signing configured (keystore.properties)') : warn('android/keystore.properties missing — release builds will be unsigned')

  console.log(problems ? `\n${red(bold(`${problems} problem(s) found.`))}` : `\n${green(bold('Ready to build.'))}`)
  process.exit(problems ? 1 : 0)
}

// ---------- gradle ----------
function gradle(tasks) {
  if (!tasks.length) fail('Usage: node scripts/android.mjs gradle <task...>')
  if (!resolveSdk({ quiet: true })) fail('Android SDK not found. Run: npm run android:doctor')
  // Explicit .\ prefix: cmd.exe skips the current directory when NoDefaultCurrentDirectoryInExePath is set.
  const wrapper = IS_WIN ? '.\\gradlew.bat' : './gradlew'
  if (!IS_WIN) chmodSync(join(ANDROID, 'gradlew'), 0o755)
  run(wrapper, tasks, { cwd: ANDROID })
}

// ---------- apk ----------
function apk(args) {
  const clean = args.includes('--clean')
  step('Checking prerequisites')
  if (!resolveSdk()) fail('Android SDK not found. Run: npm run android:doctor')
  const java = javaInfo()
  if (!java || !(java.major >= MIN_JDK)) fail(`JDK ${MIN_JDK}+ required (found: ${java ? java.line : 'none'}). Run: npm run android:doctor`)
  ok(java.line)

  step('Installing npm dependencies (if needed)')
  ensureDependencies()

  step('Building the web app (npm run build)')
  run('npm', ['run', 'build'])
  if (!existsSync(join(ROOT, 'dist', 'index.html'))) fail('npm run build finished but dist/index.html is missing.')

  step('Syncing web assets into Android (npx cap sync android)')
  run('npx', ['cap', 'sync', 'android'])

  step('Building the debug APK (gradle assembleDebug)')
  rmSync(APK_SOURCE, { force: true }) // never pick up a stale APK
  gradle(clean ? ['clean', 'assembleDebug'] : ['assembleDebug'])
  if (!existsSync(APK_SOURCE)) fail(`Gradle reported success but no APK was found at: ${APK_SOURCE}`)

  step('Copying the APK')
  mkdirSync(dirname(APK_TARGET), { recursive: true })
  copyFileSync(APK_SOURCE, APK_TARGET)
  const mb = (statSync(APK_TARGET).size / 1048576).toFixed(1)
  console.log(`\n${green(bold('✔ Build succeeded'))}\n    APK: ${bold(APK_TARGET)} (${mb} MB)\n    Install: adb install -r "${APK_TARGET}"`)
}

const [cmd, ...rest] = process.argv.slice(2)
if (cmd === 'doctor') doctor()
else if (cmd === 'gradle') gradle(rest)
else if (cmd === 'apk') apk(rest)
else fail('Usage: node scripts/android.mjs <doctor | gradle <task...> | apk [--clean]>')

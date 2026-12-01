const { execSync } = require('child_process')
const path = require('path')

exports.default = async function sign(configuration) {
  const filePath = configuration.path

  if (!filePath.endsWith('.exe') && !filePath.endsWith('.msi')) {
    return
  }

  const certPath = path.resolve(__dirname, '..', 'certs', 'certum-code-signing.pem')
  const pkcs11Module = '/usr/local/lib/libSimplySignPKCS.dylib'
  // OpenSSL 3/4 の provider 方式（libp11 0.4.13 以降・Homebrew の現行版はこちらだけ）を優先し、
  // 無ければ旧来の engine 方式を使う。osslsigncode 2.14（OpenSSL 4）は -pkcs11engine を持たない
  const pkcs11Provider = '/opt/homebrew/lib/ossl-modules/pkcs11prov.dylib'
  const pkcs11Engine = '/opt/homebrew/lib/engines-3/pkcs11.dylib'
  const fs = require('fs')
  let pkcs11Option
  if (fs.existsSync(pkcs11Provider)) {
    pkcs11Option = `-provider "${pkcs11Provider}"`
  } else if (fs.existsSync(pkcs11Engine)) {
    pkcs11Option = `-pkcs11engine "${pkcs11Engine}"`
  } else {
    throw new Error(
      '[sign] PKCS#11 の部品が見つかりません。`brew install libp11` を実行してください。\n' +
      `探した場所: ${pkcs11Provider} / ${pkcs11Engine}`
    )
  }
  const timestampUrl = 'http://time.certum.pl'

  const keyId = 'pkcs11:model=SimplySign%20C;manufacturer=CERTUM;token=Code%20Signing;type=private'

  const tmpOutput = filePath + '.signed'

  const command = [
    'osslsigncode sign',
    pkcs11Option,
    `-pkcs11module "${pkcs11Module}"`,
    `-certs "${certPath}"`,
    `-key "${keyId}"`,
    '-h sha256',
    `-ts "${timestampUrl}"`,
    `-in "${filePath}"`,
    `-out "${tmpOutput}"`,
  ].join(' ')

  console.log(`[sign] Signing: ${path.basename(filePath)}`)

  try {
    execSync(command, { stdio: 'inherit', timeout: 120_000 })
  } catch (error) {
    throw new Error(
      `[sign] Failed to sign ${path.basename(filePath)}.\n` +
      'Make sure SimplySign Desktop is connected to the cloud.\n' +
      error.message
    )
  }

  fs.renameSync(tmpOutput, filePath)

  console.log(`[sign] Signed successfully: ${path.basename(filePath)}`)
}

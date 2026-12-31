const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const yaml = require('js-yaml')

const publisherName = process.env.PANLITE_PUBLISHER_NAME?.trim()
if (!publisherName) {
  throw new Error('Set PANLITE_PUBLISHER_NAME before creating a signed release.')
}

const base = yaml.load(readFileSync(join(__dirname, 'electron-builder.yml'), 'utf8'))
const feed = { provider: 'github', owner: 'CYU1102', repo: 'Panlite' }

module.exports = {
  ...base,
  publish: feed,
  extraMetadata: { panliteUpdates: { ...feed, enabled: true, publisher: publisherName } },
  forceCodeSigning: true,
  afterSign: join(__dirname, 'scripts/verify-packaged-native.cjs'),
  win: {
    ...base.win,
    signtoolOptions: {
      ...base.win.signtoolOptions,
      publisherName,
    },
    signAndEditExecutable: true,
    signExecutable: true,
  },
}

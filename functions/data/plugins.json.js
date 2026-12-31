import { servePackedJson } from '../lib/packed-json.js'

export const onRequest = context => servePackedJson(context, {
  flag: 'registryGzip', asset: '/data/plugins-json-gzip.bin',
})

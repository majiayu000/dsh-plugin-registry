import { servePackedJson } from '../lib/packed-json.js'

export const onRequest = context => servePackedJson(context, {
  flag: 'pluginIndexGzip', asset: '/data/plugin-index-json-gzip.bin',
})

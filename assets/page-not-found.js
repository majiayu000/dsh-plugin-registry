import { loadPluginDocument, pluginIdFromPath } from './plugin-detail.js'
import { pluginRoute } from './plugin-route.js'

/*
 * 静态部署的插件页按网址逐字匹配，大小写不同就会落到这里；由 Function 处理的插件页会自己 308。
 * 能在静态分片里找到这个插件时，跳到它的规范网址。
 */
var requested = pluginIdFromPath(location.pathname)
if (requested) {
  loadPluginDocument(requested, function (path) { return fetch('/' + path) })
    .then(function (detail) {
      var route = detail && '/' + pluginRoute(detail.plugin)
      if (route && route !== location.pathname) location.replace(route)
    })
    .catch(function (error) { console.error(error) })
}

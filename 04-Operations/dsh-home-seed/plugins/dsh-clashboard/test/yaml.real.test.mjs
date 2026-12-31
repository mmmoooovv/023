import fs from 'node:fs';
import { parseYaml } from '../lib/yaml.js';
const base = 'C:/Users/11/AppData/Roaming/io.github.clash-verge-rev.clash-verge-rev/';
for (const f of ['profiles.yaml','verge.yaml','config.yaml']) {
  const v = parseYaml(fs.readFileSync(base+f,'utf8'));
  console.log('===',f,'keys=',Object.keys(v).length);
  if (f==='profiles.yaml') console.log(' current=',v.current,'items=',v.items?.length, JSON.stringify(v.items?.slice(0,1)), JSON.stringify(v.items?.slice(-1)));
  if (f==='verge.yaml') console.log(' extCtrl=',v.enable_external_controller,'mixed=',v.verge_mixed_port,'socks=',v.verge_socks_port,'tun=',v.enable_tun_mode,'sysproxy=',v.enable_system_proxy,'tests=',v.test_list?.length);
  if (f==='config.yaml') console.log(' ctrl=',v['external-controller'],'secret=',v.secret,'mixed=',v['mixed-port'],'mode=',v.mode,'tun=',JSON.stringify(v.tun)?.slice(0,100),'proxyGroups=',v['proxy-groups']?.map(g=>g.name));
}

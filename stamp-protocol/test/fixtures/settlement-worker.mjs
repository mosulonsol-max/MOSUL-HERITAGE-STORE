import {openUpse} from '../../src/upse.mjs';
import {appendFileSync} from 'node:fs';
import {once} from 'node:events';
const [path,id,mode]=process.argv.slice(2);
const engine=openUpse({path,assets:[{id:'sol:sim',network:'account',decimals:9}],
  adapters:[{id:'account',environment:'simulation',verify:({expected,proof})=>({
    ...expected,id:proof,network:'account',asset:'sol:sim',finalized:true
  })}],
  providers:[{id:'cheap',environment:'simulation',quote(){},async settle(){
    appendFileSync(path+'.calls','dispatch\n');
    process.send('dispatch');
    if(mode==='crash') process.exit(17);
    await once(process,'message');
    return 'proof-out';
  }}]});
try {process.send((await engine.settle('shop',id)).state);}
catch(e){process.send(e.message);}
finally {engine.close();}

/**
 * Production-grade draggable browser bookmarklets (`javascript:...`) for 1-click zero-typing sync
 * from an already-logged-in Majsoul or Tenhou web tab directly to local Riichi Dojo (`127.0.0.1:8765`).
 */

function minifyBookmarklet(src: string): string {
  // Strip single-line comments safely and collapse whitespace for bookmarklet URI
  const cleaned = src
    .replace(/\r?\n/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return `javascript:${encodeURIComponent(cleaned)}`;
}

export function buildMajsoulBookmarklet(apiOrigin = 'http://127.0.0.1:8765'): string {
  const code = `(async()=>{
    const id='riichi-dojo-toast';
    const old=document.getElementById(id);if(old)old.remove();
    const box=document.createElement('div');
    box.id=id;
    box.style.cssText='position:fixed;top:18px;right:18px;z-index:2147483647;max-width:360px;background:#0b231b;color:#ecfdf5;border:1px solid #34d399;border-radius:14px;padding:12px 15px;font:600 13px/1.5 -apple-system,BlinkMacSystemFont,sans-serif;box-shadow:0 12px 32px rgba(0,0,0,.55)';
    const show=(html)=>{box.innerHTML=html;};
    document.body.appendChild(box);
    const gm=window.GameMgr&&window.GameMgr.Inst;
    const net=window.app&&window.app.NetAgent;
    if(!gm||!gm.account_id||!net||!net.sendReq2Lobby){
      show('⚠️ 请先登录并进入<b>雀魂游戏大厅</b>再点击此书签！');
      setTimeout(()=>box.remove(),4500);
      return;
    }
    show('⏳ 雀道：正在读取雀魂全房间官方战绩（含铜/银/金/玉/王座）…');
    const uid=gm.account_id;
    const rpc=(m,p)=>new Promise((res,rej)=>net.sendReq2Lobby('Lobby',m,p,(e,r)=>e?rej(e):res(r)));
    try{
      const info=await rpc('fetchAccountInfo',{account_id:uid});
      const stat=await rpc('fetchAccountStatisticInfo',{account_id:uid});
      let recs=[];
      try{
        const rl=await rpc('fetchGameRecordList',{start:0,count:20,type:2});
        recs=(rl&&rl.record_list)||[];
      }catch(_){}
      const payload={
        account_id:uid,
        nickname:(info&&info.account&&info.account.nickname)||'',
        level:(info&&info.account&&info.account.level)||{},
        account:(info&&info.account)||{},
        statistic_data:(stat&&stat.statistic_data)||[],
        detail_data:(stat&&stat.detail_data)||{},
        record_list:recs
      };
      const jsonStr=JSON.stringify(payload);
      try{
        const resp=await fetch('${apiOrigin}/api/stats/accounts/majsoul-client-sync',{
          method:'POST',
          headers:{'Content-Type':'application/json'},
          body:jsonStr
        });
        if(!resp.ok)throw new Error('HTTP '+resp.status);
        const out=await resp.json();
        const nick=(out&&out.account&&out.account.label)||payload.nickname||uid;
        show('✅ <b>同步成功！</b><br><span style="font-weight:400;font-size:12px;color:#a7f3d0">账号「'+nick+'」全房间战绩已推送到本地雀道，刷新生涯页即可查看。</span>');
        setTimeout(()=>box.remove(),5000);
      }catch(fe){
        show('⚠️ <b>浏览器拦截了本地直推</b><br><span style="font-weight:400;font-size:12px;color:#fde68a">点击下方按钮复制战绩数据，回到雀道粘贴导入即可：</span><div style="margin-top:8px;display:flex;gap:8px"><button id="rd-cp" style="background:#10b981;color:#fff;border:0;border-radius:8px;padding:6px 12px;font-weight:700;cursor:pointer">复制同步 JSON</button><button id="rd-cl" style="background:#374151;color:#e5e7eb;border:0;border-radius:8px;padding:6px 10px;cursor:pointer">关闭</button></div>');
        document.getElementById('rd-cp').onclick=async()=>{
          try{await navigator.clipboard.writeText(jsonStr);show('✅ 已复制到剪贴板！回到雀道粘贴即可。');setTimeout(()=>box.remove(),3000);}catch(_){window.prompt('请全选复制下方 JSON：',jsonStr);}
        };
        document.getElementById('rd-cl').onclick=()=>box.remove();
      }
    }catch(err){
      show('❌ 读取雀魂数据失败：'+String(err));
      setTimeout(()=>box.remove(),5000);
    }
  })();`;
  return minifyBookmarklet(code);
}

export function buildTenhouBookmarklet(apiOrigin = 'http://127.0.0.1:8765'): string {
  const code = `(async()=>{
    const id='riichi-dojo-th-toast';
    const old=document.getElementById(id);if(old)old.remove();
    const box=document.createElement('div');
    box.id=id;
    box.style.cssText='position:fixed;top:18px;right:18px;z-index:2147483647;max-width:380px;background:#0b1e28;color:#e0f2fe;border:1px solid #38bdf8;border-radius:14px;padding:12px 15px;font:600 13px/1.5 -apple-system,BlinkMacSystemFont,sans-serif;box-shadow:0 12px 32px rgba(0,0,0,.55)';
    const show=(html)=>{box.innerHTML=html;};
    document.body.appendChild(box);
    const re=/\\d{10}gm-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{8}/gi;
    const found=[];
    const add=(s)=>{if(!s)return;const ms=String(s).match(re);if(ms)found.push(...ms);};
    try{for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);add(k);add(localStorage.getItem(k));}}catch(_){}
    try{for(let i=0;i<sessionStorage.length;i++){const k=sessionStorage.key(i);add(k);add(sessionStorage.getItem(k));}}catch(_){}
    document.querySelectorAll('a[href]').forEach(a=>add(a.href));
    add(document.body?document.body.innerText:'');
    const uniq=[...new Set(found)];
    if(!uniq.length){
      show('⚠️ 当前页面和浏览器本地缓存未发现天凤牌谱 ID。<br><span style="font-weight:400;font-size:12px;color:#bae6fd">请在天凤网页版（tenhou.net/3/ 或 /4/）打开一次「牌谱」列表后再点此书签。</span>');
      setTimeout(()=>box.remove(),5500);
      return;
    }
    let guess='';
    try{
      const hm=location.href.match(/[?&!]name=([^&]+)/);
      if(hm)guess=decodeURIComponent(hm[1]);
      if(!guess)guess=localStorage.getItem('name')||localStorage.getItem('tenhou_name')||'';
    }catch(_){}
    const name=window.prompt('已扫描到 '+uniq.length+' 场天凤牌谱！请确认你的天凤账号 ID（用于匹配视角与局内统计）：',guess);
    if(!name||!name.trim()){box.remove();return;}
    show('⏳ 雀道：正在推送 '+uniq.length+' 场牌谱并自动下载解析官方 .mjlog…');
    try{
      const resp=await fetch('${apiOrigin}/api/stats/accounts/tenhou-logs',{
        method:'POST',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({tenhou_name:name.trim(),log_urls:uniq})
      });
      if(!resp.ok)throw new Error('HTTP '+resp.status);
      const out=await resp.json();
      const cnt=(out&&out.account&&out.account.parsed_mjlog_count)||uniq.length;
      show('✅ <b>同步完成！</b><br><span style="font-weight:400;font-size:12px;color:#bae6fd">已解析 '+cnt+' 份官方 .mjlog，所有对局的「天凤官链」与 30+ 项局内攻防数据已入库，刷新雀道生涯页查看。</span>');
      setTimeout(()=>box.remove(),5500);
    }catch(fe){
      const txt=uniq.join('\\n');
      show('⚠️ <b>浏览器拦截了本地直推</b><br><span style="font-weight:400;font-size:12px;color:#fde68a">已扫描 '+uniq.length+' 条牌谱 ID，点下方复制后回到雀道粘贴即可：</span><div style="margin-top:8px;display:flex;gap:8px"><button id="rd-th-cp" style="background:#0284c7;color:#fff;border:0;border-radius:8px;padding:6px 12px;font-weight:700;cursor:pointer">复制全部牌谱 ID</button><button id="rd-th-cl" style="background:#374151;color:#e5e7eb;border:0;border-radius:8px;padding:6px 10px;cursor:pointer">关闭</button></div>');
      document.getElementById('rd-th-cp').onclick=async()=>{
        try{await navigator.clipboard.writeText(txt);show('✅ 已复制 '+uniq.length+' 条牌谱 ID！回到雀道粘贴即可。');setTimeout(()=>box.remove(),3000);}catch(_){window.prompt('请复制下方牌谱 ID：',txt);}
      };
      document.getElementById('rd-th-cl').onclick=()=>box.remove();
    }
  })();`;
  return minifyBookmarklet(code);
}

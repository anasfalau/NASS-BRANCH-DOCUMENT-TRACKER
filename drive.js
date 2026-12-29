/* ================================================================
   DRIVE SEARCH — public entry point
   ================================================================ */
var _dsBreadcrumb=[];
var _dsFolderMetaCache=new Map();
var _dsDriveNameCache=new Map();
function _dsJsArg(value){return "'"+String(value||'').replace(/\\/g,'\\\\').replace(/'/g,"\\'").replace(/[\r\n]/g,' ')+"'";}
function _dsAttr(value){return _esc(value).replace(/"/g,'&quot;').replace(/'/g,'&#39;');}
function _dsRememberSearch(value){try{sessionStorage.setItem('nassDriveSearchQuery',String(value||''));}catch(_){} }
function _dsRestoreSearch(){
  var input=document.getElementById('ds-input');if(!input)return;
  try{if(!input.value)input.value=sessionStorage.getItem('nassDriveSearchQuery')||'';}catch(_){}
}
function driveSearch(){
  var q=(document.getElementById('ds-input').value||'').trim();
  if(!q)return;
  _dsResetState();
  _dsRememberSearch(q);
  var resEl=document.getElementById('ds-results');
  resEl.innerHTML='<div class="ds-loading"><span class="ds-spinner"></span>Searching Google Drive…</div>';
  resEl.scrollTop=0;
  _dsShowPreviewPlaceholder();
  _dsBreadcrumb=[];_dsBack();_dsUpdateBreadcrumb();
  _gwithToken(async function(){
    try{
      var files=await _dsMultiQuery(q);
      var folderPaths=await _dsFetchFolderPaths(files);
      _dsRenderResults(files,q,null,folderPaths);
    }catch(e){resEl.innerHTML='<div class="ds-empty-state" style="color:#c0392b">Search failed: '+_esc(e.message)+'</div>';console.error('[DriveSearch]',e);}
  });
}
function _dsShowPreviewPlaceholder(){
  var panel=document.getElementById('ds-preview-panel');if(!panel)return;
  panel.innerHTML='<div class="ds-preview-placeholder"><svg xmlns="http://www.w3.org/2000/svg" width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2H6a2 2 0 00-2 2v16a2 2 0 002-2h12a2 2 0 002-2V9z"></path><polyline points="13 2 13 9 20 9"></polyline></svg><div>Select a file to preview</div></div>';
}
async function _dsFetchFolderPaths(files){
  var queue=[],seen=new Set();
  files.forEach(function(file){
    if(file.mimeType==='application/vnd.google-apps.folder'&&file.id)_dsFolderMetaCache.set(file.id,file);
    (file.parents||[]).forEach(function(id){if(id&&!seen.has(id)){seen.add(id);queue.push(id);}});
  });
  for(var depth=0;depth<12&&queue.length;depth++){
    var batch=queue.filter(function(id){return !_dsFolderMetaCache.has(id);}).slice(0,60);
    if(!batch.length)break;
    var results=await _gLimitedMap(batch,6,function(id){
      return _gDriveJson(_gDriveUrl('files/'+encodeURIComponent(id),{fields:'id,name,parents',supportsAllDrives:true})).catch(function(){return null;});
    });
    results.forEach(function(meta){
      if(!meta||!meta.id)return;
      _dsFolderMetaCache.set(meta.id,meta);
      (meta.parents||[]).forEach(function(parent){if(parent&&!seen.has(parent)){seen.add(parent);queue.push(parent);}});
    });
  }
  var driveIds=Array.from(new Set(files.map(function(file){return file.driveId||'';}).filter(Boolean)));
  var driveResults=await _gLimitedMap(driveIds,4,function(id){
    if(_dsDriveNameCache.has(id))return Promise.resolve({id:id,name:_dsDriveNameCache.get(id)});
    return _gDriveJson(_gDriveUrl('drives/'+encodeURIComponent(id),{fields:'id,name'})).then(function(drive){
      _dsDriveNameCache.set(id,drive.name||'Shared drive');return drive;
    }).catch(function(){return{id:id,name:'Shared drive'};});
  });
  driveResults.forEach(function(drive){if(drive&&drive.id&&!_dsDriveNameCache.has(drive.id))_dsDriveNameCache.set(drive.id,drive.name||'Shared drive');});
  var paths=new Map();
  files.forEach(function(file){
    var path=[],parent=(file.parents||[])[0],visited=new Set();
    while(parent&&!visited.has(parent)&&path.length<12){
      visited.add(parent);
      var meta=_dsFolderMetaCache.get(parent);
      if(!meta)break;
      path.unshift({id:meta.id,name:meta.name||'Unnamed folder'});
      parent=(meta.parents||[])[0];
    }
    var driveId=file.driveId||(file.parents||[]).map(function(id){return(_dsFolderMetaCache.get(id)||{}).driveId||'';}).filter(Boolean)[0];
    var driveName=driveId?(_dsDriveNameCache.get(driveId)||'Shared drive'):'My Drive';
    path.unshift({id:'',name:driveName});
    paths.set(file.id,path);
  });
  return paths;
}
var _dsItems=[],_dsSelected=-1,_dsFilters={type:'',direction:'',date:''};
function _dsPathText(item){return item.path.map(function(p){return p.name;}).concat(item.file.name).join(' / ');}
function _dsRenderResults(files,q,folderLabel,folderPaths,browsePath){
  _dsItems=files.map(function(f){return {file:f,path:(folderPaths&&folderPaths.get(f.id))||(browsePath?_dsBreadcrumb.slice():[])};});
  var terms=q?_dsTerms(q):[],idf=_computeIDF(terms,files.map(function(f){return f.name;}));
  _dsItems.sort(function(a,b){return Number(b.file.mimeType==='application/vnd.google-apps.folder')-Number(a.file.mimeType==='application/vnd.google-apps.folder')||_dsScoreIDF(terms,idf,b.file.name,b.file.mimeType)-_dsScoreIDF(terms,idf,a.file.name,a.file.mimeType);});
  _dsSelected=-1;
  _dsPaintResults(folderLabel);
}
function _dsVisible(item){
  var f=item.file,kind=_dsMimeLabel(f.mimeType||''),path=_dsPathText(item);
  if(_dsFilters.type&&kind!==_dsFilters.type)return false;
  if(_dsFilters.direction&&!path.toLowerCase().includes(_dsFilters.direction))return false;
  if(_dsFilters.date){
    var cutoff=Date.now()-Number(_dsFilters.date)*86400000;
    if(!f.modifiedTime||new Date(f.modifiedTime).getTime()<cutoff)return false;
  }
  return true;
}
function _dsPaintResults(folderLabel){
  var el=document.getElementById('ds-results');if(!el)return;
  var visible=_dsItems.filter(_dsVisible);
  el.innerHTML='<div class="ds-count">'+(folderLabel||visible.length+' results')+'</div>';
  if(!visible.length){el.insertAdjacentHTML('beforeend','<div class="ds-empty-state">No matching files.</div>');return;}
  visible.forEach(function(item){
    var f=item.file,i=_dsItems.indexOf(item),card=document.createElement('button');
    card.type='button';card.className='ds-result-card'+(i===_dsSelected?' is-selected':'');
    card.dataset.index=i;
    var date=f.modifiedTime?new Date(f.modifiedTime).toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric'}):'';
    card.innerHTML='<span class="ds-result-icon">'+_dsIcon(f.mimeType||'')+'</span><span class="ds-result-info"><span class="ds-result-name">'+_esc(f.name)+'</span><span class="ds-result-meta">'+_esc(date)+' · '+_esc(_dsMimeLabel(f.mimeType||''))+'</span></span>';
    card.addEventListener('click',function(){
      if(f.mimeType==='application/vnd.google-apps.folder'){_dsBrowseFolder(f.id,f.name);return;}
      _dsSelect(i);
    });
    el.appendChild(card);
  });
}
function _dsSelect(i){
  var item=_dsItems[i];if(!item||item.file.mimeType==='application/vnd.google-apps.folder')return;
  _dsSelected=i;
  document.querySelectorAll('.ds-result-card').forEach(function(c){c.classList.toggle('is-selected',Number(c.dataset.index)===i);});
  var f=item.file;
  _dsOpenPreview(f.id,f.name,f.mimeType,f.webViewLink||'',item.path.map(function(p){return p.name;}).join(' › '));
  var shell=document.getElementById('ds-shell');if(shell)shell.classList.add('ds-has-selection');
  var panel=document.getElementById('ds-preview-panel'),bar=panel.querySelector('.ds-preview-bar');
  if(!bar)return;
  var info=document.createElement('div');info.className='ds-document-info';
  var path=document.createElement('div');path.className='ds-document-path';
  if(!item.path.length)path.textContent='Location unavailable';
  item.path.forEach(function(p,n){
    if(n)path.appendChild(document.createTextNode(' › '));
    if(p.id){var link=document.createElement('button');link.type='button';link.className='ds-path-link';link.textContent=p.name;link.onclick=function(){_dsBack();_dsBrowseFolder(p.id,p.name);};path.appendChild(link);}
    else path.appendChild(document.createTextNode(p.name));
  });

  var actions=document.createElement('div');actions.className='ds-document-actions';
  function button(label,fn,disabled){var b=document.createElement('button');b.type='button';b.textContent=label;b.disabled=!!disabled;b.addEventListener('click',fn);actions.appendChild(b);}
  var indices=_dsItems.map(function(x,n){return _dsVisible(x)&&x.file.mimeType!=='application/vnd.google-apps.folder'?n:-1;}).filter(function(n){return n>=0;});
  var pos=indices.indexOf(i);
  button('‹ Prev',function(){_dsSelect(indices[pos-1]);},pos<=0);
  button('Next ›',function(){_dsSelect(indices[pos+1]);},pos<0||pos>=indices.length-1);
  button('Copy path',async function(e){
    var b=e.currentTarget;
    try{await navigator.clipboard.writeText(_dsPathText(item));b.textContent='Copied';}
    catch(_){window.prompt('Copy file path',_dsPathText(item));}
  },!item.path.length);
  var details=document.createElement('details');details.className='ds-document-details';
  var summary=document.createElement('summary');summary.textContent='Details';details.appendChild(summary);
  var body=document.createElement('div');body.className='ds-details-body';
  [['Name',f.name],['Type',_dsMimeLabel(f.mimeType||'')],['Size',f.size?_dsFmtSize(Number(f.size)):'Unavailable'],['Modified',f.modifiedTime?new Date(f.modifiedTime).toLocaleDateString('en-GB'):'Unavailable'],['Location',_dsPathText(item)]].forEach(function(pair){
    var row=document.createElement('div'),label=document.createElement('strong');label.textContent=pair[0]+'  ';row.appendChild(label);row.appendChild(document.createTextNode(pair[1]));body.appendChild(row);
  });
  var parent=item.path.slice().reverse().find(function(p){return p.id;});
  if(parent){var open=document.createElement('button');open.textContent='Browse folder';open.onclick=function(){_dsBrowseFolder(parent.id,parent.name);};body.appendChild(open);}
  body.prepend(path);details.appendChild(body);actions.appendChild(details);info.appendChild(actions);
  bar.insertAdjacentElement('afterend',info);
  _dsPlaceFocusActions();
  var back=document.createElement('button');back.className='ds-mobile-back';back.textContent='‹ Results';back.onclick=_dsBack;bar.prepend(back);
}
function _dsBack(){var shell=document.getElementById('ds-shell');if(shell)shell.classList.remove('ds-has-selection');}
function _dsSetFilter(key,value){_dsFilters[key]=value;_dsPaintResults();}
document.addEventListener('keydown',function(e){
  var shell=document.getElementById('ds-shell');
  if(!shell||!shell.getClientRects().length||e.target.closest('input,select,textarea,summary,iframe')||(e.target.closest('button')&&!e.target.closest('.ds-result-card')))return;
  if(e.key!=='ArrowDown'&&e.key!=='ArrowUp')return;
  var ids=_dsItems.map(function(x,i){return _dsVisible(x)&&x.file.mimeType!=='application/vnd.google-apps.folder'?i:-1;}).filter(function(i){return i>=0;});
  if(!ids.length)return;
  e.preventDefault();var pos=ids.indexOf(_dsSelected);
  var next=pos<0?0:Math.min(ids.length-1,Math.max(0,pos+(e.key==='ArrowDown'?1:-1)));
  _dsSelect(ids[next]);var card=document.querySelector('.ds-result-card[data-index="'+ids[next]+'"]');if(card)card.scrollIntoView({block:'nearest'});
});
var _dsRot=0,_dsZoom=0.75,_dsExpanded=false,_dsPdfUrl=null,_dsPreviewRequest=0,_dsPdfDoc=null,_dsRenderTask=0;
var _dsResizeMove=null,_dsResizeEnd=null;
var _dsExpandSvg='<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>';
var _dsCollapseSvg='<polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="10" y1="14" x2="3" y2="21"/><line x1="21" y1="3" x2="14" y2="10"/>';
function _dsResetState(){
  _dsPreviewRequest++;
  _dsRenderTask++;
  if(_dsPdfDoc){_dsPdfDoc.destroy();_dsPdfDoc=null;}
  if(_dsPdfUrl){URL.revokeObjectURL(_dsPdfUrl);_dsPdfUrl=null;}
  _dsRot=0;_dsZoom=0.75;
  _dsCurrentPage=1;

}
function _dsApplyTransform(){
  if(_dsPdfDoc){_dsRenderPdfPages();return;}
  var word=document.getElementById('ds-word-content');
  if(word){
    word.style.zoom=_dsZoom;
    word.style.transform='rotate('+_dsRot+'deg)';
    var wordLabel=document.getElementById('ds-zoom-lbl');
    if(wordLabel)wordLabel.textContent=Math.round(_dsZoom*100)+'%';
    return;
  }
  var frame=document.getElementById('ds-iframe');
  var wrap=document.getElementById('ds-iframe-wrap');
  if(!frame||!wrap)return;
  var lbl=document.getElementById('ds-zoom-lbl');
  if(lbl)lbl.textContent=Math.round(_dsZoom*100)+'%';
  if(_dsRot===0&&_dsZoom===1){
    frame.style.cssText='position:absolute;top:0;left:0;width:100%;height:100%;border:none;transform-origin:center center';
    return;
  }
  var W=wrap.clientWidth,H=wrap.clientHeight;
  var isLandscape=_dsRot===90||_dsRot===270;
  var baseW=isLandscape?H:W,baseH=isLandscape?W:H;
  frame.style.width=baseW+'px';
  frame.style.height=baseH+'px';
  frame.style.left=((W-baseW)/2)+'px';
  frame.style.top=((H-baseH)/2)+'px';
  frame.style.position='absolute';
  frame.style.border='none';
  frame.style.transformOrigin='center center';
  frame.style.transform='rotate('+_dsRot+'deg) scale('+_dsZoom+')';
}
function _dsOpenPreview(id,name,mimeType,webViewLink,folderPath){
  _dsResetState();
  var panel=document.getElementById('ds-preview-panel');if(!panel)return;
  document.querySelectorAll('#ds-results .ds-item').forEach(function(el){el.classList.remove('ds-item-active');});
  var active=document.getElementById('dsi-'+id);if(active)active.classList.add('ds-item-active');
  var previewUrl;
  if(mimeType==='application/vnd.google-apps.document'){
    previewUrl='https://docs.google.com/document/d/'+id+'/preview';
  } else if(mimeType==='application/vnd.google-apps.spreadsheet'){
    previewUrl='https://docs.google.com/spreadsheets/d/'+id+'/preview';
  } else if(mimeType==='application/vnd.google-apps.presentation'){
    previewUrl='https://docs.google.com/presentation/d/'+id+'/preview';
  } else {
    previewUrl='https://drive.google.com/file/d/'+id+'/preview';
  }
  var isPreviewable=mimeType!=='application/vnd.google-apps.folder';
  var dlUrl='https://drive.google.com/uc?export=download&id='+id;
  var isPdf=mimeType==='application/pdf'||/\.pdf$/i.test(name);
  var isWord=/\.docx$/i.test(name)||mimeType==='application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  panel.innerHTML='<div class="ds-preview-bar">'+
    '<span class="pdf-panel-label">MATCHED DOCUMENT</span>'+
    '<div class="pdf-panel-actions">'+
      '<button class="pdf-rot-btn" onclick="_dsRotate(-90)" title="Rotate left">↺</button>'+
      '<button class="pdf-rot-btn" onclick="_dsRotate(90)" title="Rotate right">↻</button>'+
      '<span class="pdf-zoom-group">'+
        '<button class="pdf-rot-btn pdf-zoom-btn" onclick="_dsZoomFn(-0.25)" title="Zoom out">&#8722;</button>'+
        '<span id="ds-zoom-lbl" class="pdf-zoom-lbl">75%</span>'+
        '<button class="pdf-rot-btn pdf-zoom-btn" onclick="_dsZoomFn(+0.25)" title="Zoom in">&#43;</button>'+
      '</span>'+
      '<button class="pdf-rot-btn pdf-expand-btn" id="ds-expand-btn" onclick="_dsToggleExpand()" title="Focus View" aria-label="Focus View" aria-pressed="false">'+
        '<svg id="ds-expand-icon" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">'+
          (_dsExpanded?_dsCollapseSvg:_dsExpandSvg)+
        '</svg>'+
      '</button>'+
      '<a href="'+dlUrl+'" target="_blank" download class="pdf-rot-btn" title="Download" style="text-decoration:none;display:flex;align-items:center;justify-content:center;font-size:15px">⤓</a>'+
      '<a href="'+_esc(webViewLink)+'" target="_blank" class="pdf-open-link" style="margin-left:6px">Open ↗</a>'+
    '</div>'+
  '</div>'+
  '<div class="ds-tracker-title">'+_esc(name)+'</div>'+
  (isPdf?'<div class="ds-reader-toolbar"><button type="button" onclick="_dsToggleThumbs()" title="Toggle page thumbnails" aria-label="Toggle page thumbnails">▤</button><span>Page</span><input id="ds-page-input" type="number" min="1" value="1" aria-label="Page number" onchange="_dsGoPage(this.value)"><span>/ <b id="ds-page-count">–</b></span><button type="button" onclick="_dsGoPage(_dsCurrentPage-1)" aria-label="Previous page">‹</button><button type="button" onclick="_dsGoPage(_dsCurrentPage+1)" aria-label="Next page">›</button></div>':'')+
  (isPreviewable
    ?'<div class="ds-preview-workspace">'+(isPdf?'<nav id="ds-thumbnails" aria-label="Document pages"></nav>':'')+'<div id="ds-iframe-wrap" style="flex:1;overflow:auto;position:relative;min-height:0">'+(isPdf||isWord?'':'<iframe id="ds-iframe" src="'+previewUrl+'" allowfullscreen sandbox="allow-scripts allow-same-origin allow-forms allow-popups" style="position:absolute;top:0;left:0;width:100%;height:100%;border:none;transform-origin:center center"></iframe>')+'</div></div>'
    :'<div class="ds-preview-placeholder" style="flex:1"><svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V9z"></path><polyline points="13 2 13 9 20 9"></polyline></svg><div>Preview not available for this file type.</div><a href="'+_esc(webViewLink||'')+'" target="_blank" class="btn btn-navy" style="font-size:12px;padding:8px 18px">Open in Drive</a></div>');
  if(isPdf)_dsLoadPdf(id);
  else if(isWord)_dsLoadWord(id);
  else if(isPreviewable)requestAnimationFrame(_dsApplyTransform);
}
var _dsWordLibraries;
var _dsCurrentPage=1,_dsThumbsVisible=true,_dsThumbTask=0;
function _dsLoadWordLibraries(){
  if(!_dsWordLibraries){
    function script(path){return new Promise(function(resolve,reject){
      var el=document.createElement('script');el.src=new URL(path,document.baseURI).href;
      el.onload=resolve;el.onerror=function(){el.remove();reject(new Error('Word preview could not be loaded.'));};document.head.appendChild(el);
    });}
    _dsWordLibraries=(window.JSZip?Promise.resolve():script('./vendor/docx/jszip.min.js'))
      .then(function(){return window.docx?null:script('./vendor/docx/docx-preview.min.js');})
      .catch(function(error){_dsWordLibraries=null;throw error;});
  }
  return _dsWordLibraries;
}
async function _dsLoadWord(id){
  var request=++_dsPreviewRequest,wrap=document.getElementById('ds-iframe-wrap');
  if(!wrap)return;
  wrap.innerHTML='<div class="ds-loading"><span class="ds-spinner"></span>Loading Word document…</div>';
  try{
    var res=await fetch(_gDriveUrl('files/'+encodeURIComponent(id),{alt:'media',supportsAllDrives:true}),{headers:{Authorization:'Bearer '+_gTok}});
    if(res.status===401){_gTok=null;throw new Error('Your Google Drive session expired. Search again to reconnect.');}
    if(!res.ok)throw new Error('Google Drive could not load this document ('+res.status+').');
    var data=await res.arrayBuffer();
    await _dsLoadWordLibraries();
    if(request!==_dsPreviewRequest)return;
    var content=document.createElement('div');content.id='ds-word-content';
    await window.docx.renderAsync(data,content,content,{inWrapper:true,renderAltChunks:false,useBase64URL:true});
    if(request!==_dsPreviewRequest)return;
    wrap.classList.add('ds-word-pages');wrap.replaceChildren(content);_dsApplyTransform();
  }catch(error){
    if(request!==_dsPreviewRequest)return;
    wrap.replaceChildren();
    var message=document.createElement('div');message.className='ds-empty-state';message.textContent=error.message;
    var link=document.createElement('a');link.href='https://drive.google.com/file/d/'+encodeURIComponent(id)+'/view';link.target='_blank';link.rel='noopener';link.textContent='Open in Google Drive';
    message.appendChild(document.createElement('br'));message.appendChild(link);wrap.appendChild(message);
  }
}
async function _dsLoadPdf(id){
  var request=++_dsPreviewRequest,wrap=document.getElementById('ds-iframe-wrap');
  if(!wrap)return;
  wrap.innerHTML='<div class="ds-loading"><span class="ds-spinner"></span>Loading PDF…</div>';
  try{
    var res=await fetch(_gDriveUrl('files/'+encodeURIComponent(id),{alt:'media',supportsAllDrives:true}),{headers:{Authorization:'Bearer '+_gTok}});
    if(res.status===401){_gTok=null;throw new Error('Your Google Drive session expired. Search again to reconnect.');}
    if(!res.ok)throw new Error('Google Drive could not load this PDF ('+res.status+').');
    var blob=await res.blob();
    if(request!==_dsPreviewRequest)return;
    var pdfjs=await import('./vendor/pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdfjs/pdf.worker.min.mjs',document.baseURI).href;
    var doc=await pdfjs.getDocument({data:await blob.arrayBuffer(),isEvalSupported:false}).promise;
    if(request!==_dsPreviewRequest){doc.destroy();return;}
    _dsPdfDoc=doc;
    _dsBuildThumbnails(doc);
    await _dsRenderPdfPages();
  }catch(error){
    if(request!==_dsPreviewRequest)return;
    wrap.replaceChildren();
    var message=document.createElement('div');message.className='ds-empty-state';message.textContent=error.message;
    var link=document.createElement('a');link.href='https://drive.google.com/file/d/'+encodeURIComponent(id)+'/view';link.target='_blank';link.rel='noopener';link.textContent='Open in Google Drive';
    message.appendChild(document.createElement('br'));message.appendChild(link);wrap.appendChild(message);
  }
}
function _dsToggleThumbs(){
  _dsThumbsVisible=!_dsThumbsVisible;
  var rail=document.getElementById('ds-thumbnails');
  if(rail)rail.hidden=!_dsThumbsVisible;
  requestAnimationFrame(function(){if(_dsPdfDoc)_dsRenderPdfPages();});
}
function _dsGoPage(value){
  if(!_dsPdfDoc)return;
  var n=Math.max(1,Math.min(_dsPdfDoc.numPages,parseInt(value,10)||1));
  var page=document.getElementById('ds-page-'+n);
  if(page){page.scrollIntoView({block:'start'});_dsCurrentPage=n;_dsUpdatePage();}
}
function _dsUpdatePage(){
  var input=document.getElementById('ds-page-input');
  if(input&&document.activeElement!==input)input.value=_dsCurrentPage;
  document.querySelectorAll('.ds-thumb').forEach(function(b){b.classList.toggle('active',Number(b.dataset.page)===_dsCurrentPage);});
}
async function _dsBuildThumbnails(doc){
  var rail=document.getElementById('ds-thumbnails'),task=++_dsThumbTask;
  var count=document.getElementById('ds-page-count'),input=document.getElementById('ds-page-input');
  if(count)count.textContent=doc.numPages;
  if(input)input.max=doc.numPages;
  if(!rail)return;
  rail.hidden=!_dsThumbsVisible;
  for(var n=1;n<=doc.numPages;n++){
    if(doc!==_dsPdfDoc||task!==_dsThumbTask)return;
    var button=document.createElement('button');button.type='button';button.className='ds-thumb';button.dataset.page=n;
    button.setAttribute('aria-label','Go to page '+n);
    var label=document.createElement('span');label.textContent=n;button.appendChild(label);
    button.onclick=(function(i){return function(){_dsGoPage(i);};})(n);
    rail.appendChild(button);
    try{
      var page=await doc.getPage(n);
      if(doc!==_dsPdfDoc||task!==_dsThumbTask)return;
      var base=page.getViewport({scale:1}),view=page.getViewport({scale:100/base.width});
      var canvas=document.createElement('canvas');canvas.width=Math.ceil(view.width);canvas.height=Math.ceil(view.height);
      button.appendChild(canvas);
      await page.render({canvasContext:canvas.getContext('2d'),viewport:view}).promise;
    }catch(_){/* Page number remains available if thumbnail rendering fails. */}
  }
  _dsUpdatePage();
}
async function _dsRenderPdfPages(){
  var doc=_dsPdfDoc,wrap=document.getElementById('ds-iframe-wrap');
  if(!doc||!wrap)return;
  var render=++_dsRenderTask,lbl=document.getElementById('ds-zoom-lbl');
  if(lbl)lbl.textContent=Math.round(_dsZoom*100)+'%';
  var oldScroll=wrap.scrollTop;
  wrap.onscroll=function(){
    var pages=wrap.querySelectorAll('[data-pdf-page]'),top=wrap.getBoundingClientRect().top+24;
    for(var p=0;p<pages.length;p++){
      if(pages[p].getBoundingClientRect().bottom>top){
        _dsCurrentPage=Number(pages[p].dataset.pdfPage);_dsUpdatePage();break;
      }
    }
  };
  wrap.replaceChildren();wrap.classList.add('ds-pdf-pages');
  for(var n=1;n<=doc.numPages;n++){
    if(render!==_dsRenderTask||doc!==_dsPdfDoc)return;
    try{
      var page=await doc.getPage(n);
      if(render!==_dsRenderTask)return;
      var base=page.getViewport({scale:1,rotation:(_dsRot+page.rotate)%360});
      var scale=Math.max(0.1,(wrap.clientWidth-32)/base.width)*_dsZoom;
      var viewport=page.getViewport({scale:scale,rotation:(_dsRot+page.rotate)%360});
      var ratio=Math.min(window.devicePixelRatio||1,2);
      var canvas=document.createElement('canvas');
      canvas.id='ds-page-'+n;canvas.dataset.pdfPage=n;
      canvas.width=Math.ceil(viewport.width*ratio);canvas.height=Math.ceil(viewport.height*ratio);
      canvas.style.width=viewport.width+'px';canvas.style.height=viewport.height+'px';
      canvas.setAttribute('aria-label','Page '+n+' of '+doc.numPages);
      wrap.appendChild(canvas);
      await page.render({canvasContext:canvas.getContext('2d'),viewport:viewport,transform:ratio===1?null:[ratio,0,0,ratio,0,0]}).promise;
    }catch(error){
      if(render!==_dsRenderTask)return;
      var msg=document.createElement('div');msg.className='ds-empty-state';msg.textContent='Could not render page '+n+'. Open the file in Drive to view it.';wrap.appendChild(msg);
    }
  }
  if(render===_dsRenderTask)wrap.scrollTop=oldScroll;
}
function _dsRotate(delta){
  _dsRot=(_dsRot+delta+360)%360;
  _dsApplyTransform();
}
function _dsZoomFn(delta){
  _dsZoom=Math.min(3,Math.max(0.25,_dsZoom+delta));
  _dsApplyTransform();
}
function _dsPlaceFocusActions(){
  var bar=document.querySelector('.ds-preview-bar'),info=document.querySelector('.ds-document-info');
  if(!bar||!info)return;
  if(_dsExpanded)bar.appendChild(info);
  else bar.insertAdjacentElement('afterend',info);
}
function _dsSetFocus(enabled){
  _dsExpanded=enabled;
  var shell=document.querySelector('.ds-shell');
  if(shell)shell.classList.toggle('ds-preview-expanded',enabled);
  document.body.classList.toggle('ds-focus-view',enabled);
  _dsPlaceFocusActions();
  var btn=document.getElementById('ds-expand-btn'),icon=document.getElementById('ds-expand-icon');
  if(btn){btn.title=enabled?'Exit Focus View':'Focus View';btn.setAttribute('aria-label',btn.title);btn.setAttribute('aria-pressed',String(enabled));}
  if(icon)icon.innerHTML=enabled?_dsCollapseSvg:_dsExpandSvg;
  requestAnimationFrame(_dsApplyTransform);
}
function _dsToggleExpand(){_dsSetFocus(!_dsExpanded);}
document.addEventListener('keydown',function(event){
  if(!_dsExpanded)return;
  if(event.key==='Escape'){event.preventDefault();_dsSetFocus(false);return;}
  if(event.target.closest('input,select,textarea,button,summary,iframe'))return;
  if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return;
  var ids=_dsItems.map(function(x,i){return _dsVisible(x)&&x.file.mimeType!=='application/vnd.google-apps.folder'?i:-1;}).filter(function(i){return i>=0;});
  var pos=ids.indexOf(_dsSelected),next=pos+(event.key==='ArrowRight'?1:-1);
  if(pos>=0&&next>=0&&next<ids.length){event.preventDefault();_dsSelect(ids[next]);}
});
function _dsStartResize(event){
  if(_dsExpanded||event.button!==0)return;
  var shell=document.getElementById('ds-shell'),left=document.querySelector('.ds-left');
  if(!shell||!left)return;
  event.preventDefault();
  var startX=event.clientX,startWidth=left.getBoundingClientRect().width;
  _dsResizeMove=function(moveEvent){
    var maxWidth=Math.max(220,shell.clientWidth-418);
    var width=Math.min(maxWidth,Math.max(220,startWidth+moveEvent.clientX-startX));
    shell.style.setProperty('--ds-left-width',width+'px');
    _dsApplyTransform();
    try{localStorage.setItem('nassDriveSearchSplitV2',String(Math.round(width)));}catch(_){}
  };
  _dsResizeEnd=function(){
    document.removeEventListener('pointermove',_dsResizeMove);
    document.removeEventListener('pointerup',_dsResizeEnd);
    document.removeEventListener('pointercancel',_dsResizeEnd);
    _dsResizeMove=null;_dsResizeEnd=null;
  };
  document.addEventListener('pointermove',_dsResizeMove);
  document.addEventListener('pointerup',_dsResizeEnd);
  document.addEventListener('pointercancel',_dsResizeEnd);
}
function _dsResizeKey(event){
  if(event.key!=='ArrowLeft'&&event.key!=='ArrowRight')return;
  var shell=document.getElementById('ds-shell'),left=document.querySelector('.ds-left');
  if(!shell||!left)return;
  event.preventDefault();
  var maxWidth=Math.max(220,shell.clientWidth-418);
  var delta=event.key==='ArrowRight'?40:-40;
  var width=Math.min(maxWidth,Math.max(220,left.getBoundingClientRect().width+delta));
  shell.style.setProperty('--ds-left-width',width+'px');
  _dsApplyTransform();
  try{localStorage.setItem('nassDriveSearchSplitV2',String(Math.round(width)));}catch(_){}
}
function _dsRestoreSplit(){
  var shell=document.getElementById('ds-shell');if(!shell)return;
  try{
    var width=Number(localStorage.getItem('nassDriveSearchSplitV2'));
    if(width>=220)shell.style.setProperty('--ds-left-width',Math.min(width,Math.max(220,shell.clientWidth-418))+'px');
  }catch(_){}
}
_dsRestoreSplit();
_dsRestoreSearch();
window.addEventListener('resize',function(){if(_dsRot!==0||_dsZoom!==1)_dsApplyTransform();_dsRestoreSplit();});
function _dsBrowseFolder(folderId,folderName){
  if(_dsExpanded)_dsSetFocus(false);
  _dsBack();_dsShowPreviewPlaceholder();
  var resEl=document.getElementById('ds-results');
  resEl.innerHTML='<div class="ds-loading"><span class="ds-spinner"></span>Loading folder…</div>';
  var trail=[],current=_dsFolderMetaCache.get(folderId),visited=new Set();
  while(current&&current.id&&!visited.has(current.id)&&trail.length<12){
    visited.add(current.id);trail.unshift({id:current.id,name:current.name||folderName});
    current=_dsFolderMetaCache.get((current.parents||[])[0]);
  }
  if(trail.length)_dsBreadcrumb=trail;
  else if(!_dsBreadcrumb.length||_dsBreadcrumb[_dsBreadcrumb.length-1].id!==folderId)_dsBreadcrumb.push({id:folderId,name:folderName});
  _dsUpdateBreadcrumb();
  _gwithToken(async function(){
    try{
      var flds='files(id,name,mimeType,modifiedTime,webViewLink,size,parents,driveId)';
      var tail='&fields='+flds+'&pageSize=100&supportsAllDrives=true&includeItemsFromAllDrives=true&orderBy=folder,name';
      var hdr={'Authorization':'Bearer '+_gTok};
      var res=await fetch('https://www.googleapis.com/drive/v3/files?q='+encodeURIComponent("'"+folderId+"' in parents and trashed=false")+tail,{headers:hdr});
      var data=await res.json();
      var files=data.files||[];
      var folderPaths=await _dsFetchFolderPaths(files);
      var bcrumb=_dsBreadcrumb.map(function(s){return s.name;}).join(' › ');
      _dsRenderResults(files,null,_esc(folderName)+' — '+files.length+' item'+(files.length===1?'':'s'),folderPaths,bcrumb);
    }catch(e){resEl.innerHTML='<div class="ds-empty-state" style="color:#c0392b">Failed to load folder: '+_esc(e.message)+'</div>';}
  });
}
function _dsUpdateBreadcrumb(){
  var el=document.getElementById('ds-breadcrumb');if(!el)return;
  if(!_dsBreadcrumb.length){el.style.display='none';return;}
  el.style.display='flex';
  el.innerHTML='<button class="ds-breadcrumb-btn" onclick="_dsBreadcrumbHome()">Search results</button>'+
    _dsBreadcrumb.map(function(seg,i){
      return'<span class="ds-breadcrumb-sep">›</span>'+
        (i<_dsBreadcrumb.length-1
          ?'<button class="ds-breadcrumb-btn" onclick="_dsBreadcrumbTo('+i+')">'+_esc(seg.name)+'</button>'
          :'<span style="font-weight:600;color:var(--fg-ink)">'+_esc(seg.name)+'</span>');
    }).join('');
}
function _dsBreadcrumbHome(){
  _dsResetState();
  _dsBreadcrumb=[];_dsUpdateBreadcrumb();
  var input=document.getElementById('ds-input');
  if(input&&input.value.trim()){driveSearch();return;}
  var resEl=document.getElementById('ds-results');
  if(resEl)resEl.innerHTML='<div class="ds-empty-state">Enter a search term to find documents in Google Drive.</div>';
  _dsShowPreviewPlaceholder();
}
function _dsBreadcrumbTo(idx){var seg=_dsBreadcrumb[idx];_dsBreadcrumb=_dsBreadcrumb.slice(0,idx);_dsBrowseFolder(seg.id,seg.name);}
/* ── Multi-strategy parallel query ─────────────────────────────── */
async function _dsMultiQuery(q){
  var seen=new Map();
  var add=function(files){(files||[]).forEach(function(f){if(!seen.has(f.id))seen.set(f.id,f);});};
  var flds='files(id,name,mimeType,modifiedTime,webViewLink,size,parents,driveId)';
  var tail='&fields='+flds+'&pageSize=30&supportsAllDrives=true&includeItemsFromAllDrives=true';
  var hdr={'Authorization':'Bearer '+_gTok};
  var qc=q.replace(/'/g,'');

  // Tokenise: extract meaningful terms (min 3 chars, not stop-words)
  var terms=_dsTerms(q);

  // Build query set — phrase match + individual terms (up to 4), all trashed=false
  var queries=["fullText contains '"+qc+"' and trashed=false",
               "name contains '"+qc+"' and trashed=false"];
  terms.slice(0,4).forEach(function(t){
    if(t!==qc.toLowerCase())queries.push("fullText contains '"+t+"' and trashed=false");
  });

  // Fire all in parallel
  var results=await Promise.all(queries.map(function(query){
    return fetch('https://www.googleapis.com/drive/v3/files?q='+encodeURIComponent(query)+tail+'&orderBy=modifiedTime+desc',{headers:hdr})
      .then(function(r){return r.json();}).then(function(d){return d.files||[];}).catch(function(){return[];});
  }));
  results.forEach(add);
  return Array.from(seen.values());
}

/* ── Extract meaningful terms from a free-text query ───────────── */
function _dsTerms(q){
  // Extract quoted phrases first
  var phrases=[];
  q.replace(/"([^"]+)"/g,function(_,p){phrases.push(p.toLowerCase().trim());});
  var base=q.replace(/"[^"]*"/g,' ').toLowerCase().replace(/[^a-z0-9\s]/g,' ');
  var words=base.split(/\s+/).filter(function(w){return w.length>=3&&!_gStop.has(w);});
  return phrases.concat(words).filter(function(w,i,a){return a.indexOf(w)===i;});
}

/* ── Relevance score (0–1) of a filename to a query ────────────── */
function _dsRelevance(q,filename,mime){
  var fname=filename.toLowerCase().replace(/\.[a-z]{2,5}$/i,'').replace(/[^a-z0-9\s]/g,' ');
  var terms=_dsTerms(q);
  if(!terms.length)return 0;
  var qNorm=q.toLowerCase().replace(/[^a-z0-9\s]/g,' ').trim();
  // Exact phrase → perfect score
  if(fname.includes(qNorm))return 1.0;
  // Weighted term overlap — miss penalty prevents generic shared terms
  // from masking a name/service-number mismatch
  var total=0,matched=0,missed=0;
  terms.forEach(function(t){
    var w=Math.max(1,t.length-2);
    total+=w;
    if(fname.includes(t))matched+=w;
    else missed+=w;
  });
  if(!total)return 0;
  var base=Math.max(0,(matched-missed*2)/total);
  if(mime==='application/pdf')base=Math.min(1,base+0.05);
  return base;
}

/* ── IDF-weighted relevance score (0–1) for Drive Search results ── */
// Uses per-result IDF so generic terms (appear in many files) are down-weighted
// automatically; rare/unique terms (names, service numbers) carry more weight.
function _dsScoreIDF(terms,idf,filename,mime){
  var fname=filename.toLowerCase().replace(/\.[a-z]{2,5}$/i,'').replace(/[^a-z0-9\s]/g,' ');
  if(!terms.length)return 0;
  var total=0,matched=0,missed=0;
  terms.forEach(function(t){
    var w=idf[t]!=null?idf[t]:Math.max(1,t.length-2);
    total+=w;
    if(fname.includes(t))matched+=w;
    else missed+=w;
  });
  if(!total)return 0;
  var base=Math.max(0,(matched-missed*2)/total);
  if(mime==='application/pdf')base=Math.min(1,base+0.05);
  return base;
}

/* ── Highlight matched terms in the file name ───────────────────── */
function _dsHighlight(escaped,q){
  var terms=_dsTerms(q);
  var out=escaped;
  terms.slice(0,5).forEach(function(t){
    if(t.length<3)return;
    var re=new RegExp('('+t.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+')','gi');
    out=out.replace(re,'<mark class="ds-hl">$1</mark>');
  });
  return out;
}

/* ── Helpers ────────────────────────────────────────────────────── */
function _dsIcon(mime){if(mime==='application/pdf')return'📄';if(mime.includes('spreadsheet')||mime.includes('excel'))return'📊';if(mime.includes('document')||mime.includes('word'))return'📝';if(mime.includes('presentation')||mime.includes('powerpoint'))return'📋';if(mime.includes('image'))return'🖼️';if(mime.includes('folder'))return'📁';return'📎';}
function _dsMimeLabel(mime){if(mime==='application/pdf')return'PDF';if(mime.includes('spreadsheet')||mime.includes('excel'))return'Spreadsheet';if(mime.includes('document')||mime.includes('word'))return'Document';if(mime.includes('presentation')||mime.includes('powerpoint'))return'Presentation';if(mime.includes('image'))return'Image';if(mime.includes('folder'))return'Folder';return'File';}
function _dsFmtSize(b){if(b<1024)return b+'B';if(b<1048576)return Math.round(b/1024)+'KB';return(b/1048576).toFixed(1)+'MB';}
function dsPreview(id,name,link){_dsOpenPreview(id,name,'application/pdf',link||'');}

// ── Google Drive PDF Integration ──────────────────────────────
var GDRIVE_FOLDER_ID='1_kCMWABUCIVR43uL0CCvATXn3Iog-5mP'; // outgoing folder
var GDRIVE_INCOMING_FOLDER_ID=window.NASS_DRIVE_INCOMING_FOLDER_ID||'1CvD1Ludf3u0KH-hONKITSD9KYrw5SrN1';

// ── Stop words to ignore when picking search terms ──
var _gStop=new Set(['that','this','with','from','have','will','been','were','they','their','which','when','what','where','also','more','into','some','than','then','there','these','those','after','about','other','your','each','such','over','both','during','before','between','should','could','would','shall','must','being','having','making','taking','request','order','ensure','conduct','first','second','third','within','under','above','following','regard','subject','letter','dated','naval','headquarters','branch','navy','nigerian','officer','command','approval','international','assessment','assessments','establishment','establishments','infrastructure','environmental','management','conference','compliance','standardisation','production','presentation','inspection','invitation','attend','place','work','safety','report','executive','evaluation','annual','facilities','office','purchase','senior','retired','exercise','general','quarter','systems','standard','standards','equipment','items','funds','review','summary','activities','information','operations','random','hazards','joint','video','audit','ships','minute','action','forward','herewith','attached','copy','copies','reference','attention','necessary','required','submit','submitted','provide','provided','note','noted','seen','date','please','kindly','urgent','immediate','memo','signal','flag','issue','issued','direct','directed','follow','upon','into','back','down','from','been','done','made','take','came','come','went','went','come','goes','going','give','given','keep','kept','hold','held','show','shown','find','found','know','known','said','says','said','well','very','just','only','also','much','many','most','more','less','same','like','used','uses','need','needed','using','used',]);

// ── Compute IDF weights for terms across a set of filenames ──
// idf[t] = log((N+1) / max(1, df[t])), floored at 0.1.
// A term in every filename scores ~0.1 (generic); one in only 1 scores high (discriminating).
function _computeIDF(terms,fnames){
  var N=fnames.length;
  var idf={};
  terms.forEach(function(t){
    var tw=typeof t==='object'?t.w:t;
    var df=0;
    fnames.forEach(function(fn){if(fn.toLowerCase().replace(/[^a-z0-9\s]/g,' ').includes(tw))df++;});
    idf[tw]=Math.max(0.1,Math.log((N+1)/Math.max(1,df)));
  });
  return idf;
}

// ── Pick the N most distinctive words from a text ──
// Returns [{w, acronym}] — acronym=true when word was uppercase in a mixed-case subject.
function _gDistinct(text,n){
  var raw=text||'';
  var upCt=(raw.match(/[A-Z]/g)||[]).length;
  var loCt=(raw.match(/[a-z]/g)||[]).length;
  var allCaps=upCt>loCt*2;
  var seen=new Set(),words=[];
  function add(w,acr){if(w.length>2&&!_gStop.has(w)&&!seen.has(w)){seen.add(w);words.push({w:w,acronym:acr});}}
  if(!allCaps){
    (raw.match(/\b[A-Z]{2,}\b/g)||[]).forEach(function(w){add(w.toLowerCase(),true);});
    raw.toLowerCase().replace(/[^a-z0-9\s]/g,' ').split(/\s+/)
      .filter(function(w){return w.length>4;}).forEach(function(w){add(w,false);});
  }else{
    raw.toLowerCase().replace(/[^a-z0-9\s]/g,' ').split(/\s+/)
      .filter(function(w){return w.length>4;})
      .sort(function(a,b){return b.length-a.length;})
      .forEach(function(w){add(w,false);});
  }
  return words.slice(0,n);
}

// ── Score a PDF filename against a record subject (0–1) ──
// Acronyms (uppercase in mixed-case text) get 2.5× weight.
// Exact phrase match → 1.0 immediately.
// Partial match: first 70% of term → 0.4× weight.
function _gScore(subject,filename,idf){
  var terms=_gDistinct(subject,12);
  var fname=filename.toLowerCase().replace(/\.pdf$/i,'').replace(/[^a-z0-9\s]/g,' ');
  if(!terms.length)return 0;
  // Exact phrase bonus
  var subNorm=subject.toLowerCase().replace(/[^a-z0-9\s]/g,' ').replace(/\s+/g,' ').trim();
  if(subNorm.length>=10&&fname.includes(subNorm))return 1.0;
  var total=0,matched=0,missed=0;
  terms.forEach(function(t){
    var boost=t.acronym?2.5:1.0;
    // IDF from candidate set (if provided) supersedes length heuristic
    var termIdf=idf&&idf[t.w]!=null?idf[t.w]:Math.max(1,t.w.length-2);
    var wt=termIdf*boost;
    total+=wt;
    if(fname.includes(t.w))matched+=wt;
    else missed+=wt;
  });
  if(!total)return 0;
  return Math.max(0,(matched-missed*2)/total);
}

// The file reference isn't part of scanned filenames; record lookup searches titles only.
async function _gCandidates(subject,folderIds){return _gFetchCandidates(subject,folderIds);}

// ── Folder-first record lookup ───────────────────────────────────
// The outgoing folder is configured above. Incoming can be configured by
// setting window.NASS_DRIVE_INCOMING_FOLDER_ID; otherwise discover its
// matching sibling beside the outgoing folder.
var _gFolderTreeCache=new Map();
var _gFolderTreeTtl=10*60*1000;
var _gIncomingFolderCache={id:'',time:0};
function _gDriveUrl(path,params){
  var url='https://www.googleapis.com/drive/v3/'+path;
  var pairs=[];
  Object.keys(params||{}).forEach(function(k){if(params[k]!=null&&params[k]!=='')pairs.push(encodeURIComponent(k)+'='+encodeURIComponent(params[k]));});
  return url+(pairs.length?'?'+pairs.join('&'):'');
}
async function _gDriveJson(url){
  var res=await fetch(url,{headers:{'Authorization':'Bearer '+_gTok}});
  var data=await res.json().catch(function(){return{};});
  if(!res.ok||data.error)throw new Error((data.error&&data.error.message)||('Google Drive request failed ('+res.status+')'));
  return data;
}
async function _gDriveList(q,fields,maxPages){
  var files=[],pageToken=null;
  for(var page=0;page<(maxPages||2);page++){
    var data=await _gDriveJson(_gDriveUrl('files',{q:q,fields:'nextPageToken,files('+fields+')',pageSize:100,pageToken:pageToken,supportsAllDrives:true,includeItemsFromAllDrives:true}));
    files=files.concat(data.files||[]);
    pageToken=data.nextPageToken;
    if(!pageToken)break;
  }
  return files;
}
async function _gDiscoverIncomingSibling(){
  var explicit=String(GDRIVE_INCOMING_FOLDER_ID||'');
  var linkId=explicit.match(/\/folders\/([\w-]+)/)||explicit.match(/[?&]id=([\w-]+)/);
  if(linkId)return decodeURIComponent(linkId[1]);
  if(explicit)return explicit;
  if(Date.now()-_gIncomingFolderCache.time<_gFolderTreeTtl)return _gIncomingFolderCache.id;
  try{
    var outgoing=await _gDriveJson(_gDriveUrl('files/'+encodeURIComponent(GDRIVE_FOLDER_ID),{fields:'id,name,parents',supportsAllDrives:true}));
    var parent=(outgoing.parents||[])[0];
    if(!parent)return '';
    var siblings=await _gDriveList("'"+parent+"' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false",'id,name,mimeType',3);
    var incoming=siblings.filter(function(f){return /\bincoming\b/i.test(f.name||'');});
    var expected=(outgoing.name||'').replace(/outgoing/ig,'incoming').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
    var exact=incoming.filter(function(f){return(f.name||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()===expected;});
    if(exact.length===1){_gIncomingFolderCache={id:exact[0].id,time:Date.now()};return exact[0].id;}
    if(incoming.length===1){_gIncomingFolderCache={id:incoming[0].id,time:Date.now()};return incoming[0].id;}
    if(incoming.length>1)console.warn('[Drive] Multiple incoming sibling folders found; configure NASS_DRIVE_INCOMING_FOLDER_ID to choose one.');
  }catch(e){console.warn('[Drive] Could not discover incoming sibling folder:',e.message);}
  _gIncomingFolderCache={id:'',time:Date.now()};
  return '';
}
async function _gResolveSearchRoots(){
  var roots=[];
  if(GDRIVE_FOLDER_ID)roots.push(GDRIVE_FOLDER_ID);
  var incoming=await _gDiscoverIncomingSibling();
  if(incoming)roots.push(incoming);
  return roots.filter(function(id,i,a){return id&&a.indexOf(id)===i;});
}
async function _gExpandSearchFolders(roots){
  var key=roots.slice().sort().join('|'),cached=_gFolderTreeCache.get(key);
  if(cached&&Date.now()-cached.time<_gFolderTreeTtl)return cached.ids.slice();
  // Keep a focused search responsive even when a configured root contains a
  // very large folder tree. The agent can still fall back to a global search.
  var ids=roots.slice(),seen=new Set(ids),queue=roots.slice(),maxFolders=60;
  while(queue.length&&ids.length<maxFolders){
    var batch=queue.splice(0,4);
    var children=await Promise.all(batch.map(function(parent){
      var q="'"+parent+"' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false";
      return _gDriveList(q,'id,name,mimeType',3).catch(function(e){console.warn('[Drive] Folder listing failed:',e.message);return[];});
    }));
    children.forEach(function(list){list.forEach(function(f){if(f.id&&!seen.has(f.id)&&ids.length<maxFolders){seen.add(f.id);ids.push(f.id);queue.push(f.id);}});});
  }
  if(queue.length)console.warn('[Drive] Folder search scope reached the 200-folder safety cap.');
  _gFolderTreeCache.set(key,{time:Date.now(),ids:ids.slice()});
  return ids;
}
function _gLimitedMap(items,limit,worker){
  var out=new Array(items.length),next=0;
  var workers=Array.from({length:Math.min(limit,items.length)},async function(){
    while(next<items.length){var i=next++;try{out[i]=await worker(items[i],i);}catch(e){out[i]=null;console.warn('[Drive] Candidate query failed:',e.message);}}
  });
  return Promise.all(workers).then(function(){return out;});
}
function _gEscapeQueryLiteral(value){return String(value||'').replace(/\\/g,'\\\\').replace(/'/g,"\\'");}
async function _gFetchCandidates(subject,folderIds){
  var terms=_gDistinct(subject,5).map(function(t){return t.w;});
  var phrase=(subject||'').replace(/[^A-Za-z0-9\s]/g,' ').replace(/\s+/g,' ').trim().slice(0,80);
  if(!terms.length&&phrase.length<10)return[];
  var parentGroups=[null];
  if(folderIds&&folderIds.length){parentGroups=[];for(var i=0;i<folderIds.length;i+=35)parentGroups.push(folderIds.slice(i,i+35));}
  var queries=[];
  parentGroups.forEach(function(group){
    var parentClause=group?' and ('+group.map(function(id){return"'"+id+"' in parents";}).join(' or ')+')':'';
    var base="mimeType='application/pdf' and trashed=false"+parentClause;
    if(phrase.length>=10&&phrase.length<=80)queries.push({q:base+" and name contains '"+_gEscapeQueryLiteral(phrase)+"'",phrase:true});
    terms.forEach(function(term){queries.push({q:base+" and name contains '"+_gEscapeQueryLiteral(term)+"'",phrase:false});});
  });
  var results=await _gLimitedMap(queries,4,function(item){
    return _gDriveList(item.q,'id,name,mimeType,webViewLink,parents,modifiedTime',2).then(function(files){return{files:files,phrase:item.phrase};});
  });
  var seen=new Map();
  results.forEach(function(result){if(!result)return;result.files.forEach(function(f){
    if(!seen.has(f.id)){if(result.phrase)f._phrase=true;seen.set(f.id,f);}
    else if(result.phrase)seen.get(f.id)._phrase=true;
  });});
  return Array.from(seen.values());
}
function _gBestCandidate(subject,candidates){
  if(!candidates.length)return{file:null,score:0};
  var phrase=candidates.filter(function(f){return f._phrase;}),pool=phrase.length?phrase:candidates;
  var terms=_gDistinct(subject,12),idf=_computeIDF(terms,pool.map(function(f){return f.name;}));
  var best=null,bestScore=0;
  pool.forEach(function(f){var score=_gScore(subject,f.name,idf);if(score>bestScore){best=f;bestScore=score;}});
  if(phrase.length===1){best=phrase[0];bestScore=1;}
  return{file:best,score:bestScore};
}
async function _gFolderFirstSearch(subject){
  var folderCandidates=[];
  try{
    var roots=await _gResolveSearchRoots();
    if(roots.length){var folders=await _gExpandSearchFolders(roots);folderCandidates=await _gFetchCandidates(subject,folders);}
  }catch(e){console.warn('[Drive] Folder-first search failed; falling back to Drive-wide search:',e.message);}
  var folderMatch=_gBestCandidate(subject,folderCandidates);
  console.log('[Drive] Folder-first candidates:',folderCandidates.length,'best score:',folderMatch.score.toFixed(3));
  if(folderMatch.file&&folderMatch.score>=0.28)return folderMatch.file;

  var globalCandidates=await _gFetchCandidates(subject,null),all=new Map();
  folderCandidates.concat(globalCandidates).forEach(function(f){if(!all.has(f.id))all.set(f.id,f);});
  var best=_gBestCandidate(subject,Array.from(all.values()));
  console.log('[Drive] Drive-wide fallback candidates:',globalCandidates.length,'best score:',best.score.toFixed(3));
  return best.file&&best.score>=0.08?best.file:null;
}

// ── Find best matching PDF ──
async function _gsearch(subject, fileref){
  return _gFolderFirstSearch(subject);
}

// ── UI orchestration ──
function gdriveSearchForRecord(subject, fileref){
  var panel=document.getElementById('d-pdf-panel');
  var loading=document.getElementById('d-pdf-loading');
  var frame=document.getElementById('d-pdf-frame');
  var titleEl=document.getElementById('d-pdf-title');
  var openLink=document.getElementById('d-pdf-open');
  var mbox=document.querySelector('.detail-mbox');
  if(!panel)return;
  panel.style.display='flex';
  if(loading)loading.style.display='flex';
  if(frame)resetTrackerReader();
  if(titleEl)titleEl.textContent='';
  if(mbox)mbox.classList.add('detail-has-pdf');
  _gwithToken(async function(){
    var file=await _gsearch(subject, fileref);
    if(loading)loading.style.display='none';
    var subjectEl=document.getElementById('d-subject');
    if(file){
      if(titleEl)titleEl.textContent=file.name.replace(/\.pdf$/i,'');
      var wvl=file.webViewLink||'#';
      if(openLink)openLink.href=wvl;
      if(subjectEl){subjectEl.href=wvl;subjectEl.classList.add('detail-subject-linked');}
      loadTrackerReader(file.id,wvl);
    }else{
      panel.style.display='none';
      if(mbox)mbox.classList.remove('detail-has-pdf');
      if(subjectEl){subjectEl.removeAttribute('href');subjectEl.classList.remove('detail-subject-linked');}
    }
  });
}

// Tracker document reader
var _trackerDoc=null,_trackerRequest=0,_trackerRender=0,_trackerPage=1,_trackerZoom=.75,_trackerRotation=0,_trackerThumbs=true,_trackerExpanded=false;
function resetTrackerReader(){
  _trackerRequest++;_trackerRender++;
  if(_trackerDoc){_trackerDoc.destroy();_trackerDoc=null;}
  _trackerPage=1;_trackerZoom=.75;_trackerRotation=0;
  ['d-pdf-rotate-wrap','d-thumbnails'].forEach(function(id){var el=document.getElementById(id);if(el){el.replaceChildren();el.onscroll=null;}});
  var label=document.getElementById('d-pdf-zoom-lbl');if(label)label.textContent='75%';
  var count=document.getElementById('d-page-count');if(count)count.textContent='–';
  var input=document.getElementById('d-page-input');if(input)input.value=1;
}
async function loadTrackerReader(id,url){
  resetTrackerReader();
  var request=_trackerRequest,wrap=document.getElementById('d-pdf-rotate-wrap');
  if(!wrap)return;
  wrap.textContent='Loading document…';
  try{
    var res=await fetch(_gDriveUrl('files/'+encodeURIComponent(id),{alt:'media',supportsAllDrives:true}),{headers:{Authorization:'Bearer '+_gTok}});
    if(!res.ok)throw new Error('Drive returned '+res.status);
    var data=await res.arrayBuffer(),pdfjs=await import('./vendor/pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc=new URL('./vendor/pdfjs/pdf.worker.min.mjs',document.baseURI).href;
    var doc=await pdfjs.getDocument({data:data,isEvalSupported:false}).promise;
    if(request!==_trackerRequest){doc.destroy();return;}
    _trackerDoc=doc;
    var count=document.getElementById('d-page-count');if(count)count.textContent=doc.numPages;
    document.getElementById('d-page-input').max=doc.numPages;
    await renderTrackerPages();
    if(request===_trackerRequest)buildTrackerThumbs(doc);
  }catch(error){
    if(request!==_trackerRequest)return;
    wrap.replaceChildren();
    var link=document.createElement('a');link.href=url||'https://drive.google.com/file/d/'+encodeURIComponent(id)+'/view';link.target='_blank';link.rel='noopener';link.textContent='Open in Drive';
    wrap.append(document.createTextNode('Unable to display document. '),link);
  }
}
async function renderTrackerPages(){
  var doc=_trackerDoc,wrap=document.getElementById('d-pdf-rotate-wrap');if(!doc||!wrap)return;
  var render=++_trackerRender,keep=_trackerPage;
  wrap.replaceChildren();
  var label=document.getElementById('d-pdf-zoom-lbl');if(label)label.textContent=Math.round(_trackerZoom*100)+'%';
  // Reserve page sizes before rendering so navigation and scrolling remain stable.
  for(var n=1;n<=doc.numPages;n++){
    var page=await doc.getPage(n);if(render!==_trackerRender||doc!==_trackerDoc)return;
    var base=page.getViewport({scale:1,rotation:(page.rotate+_trackerRotation)%360});
    var view=page.getViewport({scale:Math.max(.1,(wrap.clientWidth-32)/base.width)*_trackerZoom,rotation:(page.rotate+_trackerRotation)%360});
    var canvas=document.createElement('canvas');canvas.id='d-page-'+n;canvas.dataset.page=n;
    canvas.style.width=view.width+'px';canvas.style.height=view.height+'px';
    var ratio=Math.min(window.devicePixelRatio||1,2);canvas.width=Math.ceil(view.width*ratio);canvas.height=Math.ceil(view.height*ratio);
    wrap.appendChild(canvas);
    try{await page.render({canvasContext:canvas.getContext('2d'),viewport:view,transform:ratio===1?null:[ratio,0,0,ratio,0,0]}).promise;}catch(_){}
  }
  if(render!==_trackerRender)return;
  wrap.onscroll=function(){
    var top=wrap.getBoundingClientRect().top+24;
    wrap.querySelectorAll('canvas').forEach(function(c){if(c.getBoundingClientRect().bottom>top&&!wrap._found){_trackerPage=Number(c.dataset.page);wrap._found=true;}});
    wrap._found=false;updateTrackerPage();
  };
  trackerGoPage(keep);
}
function updateTrackerPage(){
  var input=document.getElementById('d-page-input');if(input&&input!==document.activeElement)input.value=_trackerPage;
  document.querySelectorAll('#d-thumbnails .ds-thumb').forEach(function(b){b.classList.toggle('active',Number(b.dataset.page)===_trackerPage);});
}
function trackerGoPage(n){
  if(!_trackerDoc)return;
  _trackerPage=Math.max(1,Math.min(_trackerDoc.numPages,parseInt(n,10)||1));
  var page=document.getElementById('d-page-'+_trackerPage),wrap=document.getElementById('d-pdf-rotate-wrap');
  if(page&&wrap)wrap.scrollTop+=page.getBoundingClientRect().top-wrap.getBoundingClientRect().top-12;
  updateTrackerPage();
}
async function buildTrackerThumbs(doc){
  var rail=document.getElementById('d-thumbnails');if(!rail)return;
  rail.hidden=!_trackerThumbs;
  for(var n=1;n<=doc.numPages;n++){
    if(doc!==_trackerDoc)return;
    var b=document.createElement('button');b.type='button';b.className='ds-thumb';b.dataset.page=n;b.setAttribute('aria-label','Go to page '+n);
    var label=document.createElement('span');label.textContent=n;b.appendChild(label);
    b.onclick=(function(i){return function(){trackerGoPage(i);};})(n);rail.appendChild(b);
    try{
      var page=await doc.getPage(n);if(doc!==_trackerDoc)return;
      var base=page.getViewport({scale:1}),view=page.getViewport({scale:100/base.width});
      var c=document.createElement('canvas');c.width=Math.ceil(view.width);c.height=Math.ceil(view.height);b.appendChild(c);
      await page.render({canvasContext:c.getContext('2d'),viewport:view}).promise;
    }catch(_){}
  }
  updateTrackerPage();
}
function toggleTrackerThumbs(){
  _trackerThumbs=!_trackerThumbs;document.getElementById('d-thumbnails').hidden=!_trackerThumbs;
  requestAnimationFrame(renderTrackerPages);
}
function rotatePdf(delta){_trackerRotation=(_trackerRotation+delta+360)%360;renderTrackerPages();}
function zoomPdf(delta){_trackerZoom=Math.min(4,Math.max(.5,_trackerZoom+delta));renderTrackerPages();}
function togglePdfExpand(){_trackerExpanded=!_trackerExpanded;var box=document.querySelector('.detail-mbox');if(box)box.classList.toggle('pdf-panel-expanded',_trackerExpanded);requestAnimationFrame(renderTrackerPages);}
function resetPdfExpand(){_trackerExpanded=false;var box=document.querySelector('.detail-mbox');if(box)box.classList.remove('pdf-panel-expanded');}
window.addEventListener('resize',function(){if(_trackerDoc)renderTrackerPages();});

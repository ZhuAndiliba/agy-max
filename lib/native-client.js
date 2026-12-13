(() => {
  const version='1.5.3';
  const buildHash=globalThis.__agyNativeBuildHash||'';
  const hookNames=globalThis.__agyNativeBindings?.names||{resolve:'sjc',segment:'Yyc',menu:'lHc'};
  if(globalThis.__agyNativeAdapter?.version===version&&(!buildHash||globalThis.__agyNativeAdapter?.buildHash===buildHash)&&globalThis.__agyNativeAdapter.active)return;
  globalThis.__agyNativeAdapter?.dispose?.();
  let disposed=false;
  const fiber = element => element?.[Object.keys(element).find(key => key.startsWith('__reactFiber$'))];
  function providers(element) {
    const result = [];
    for (let node = fiber(element); node; node = node.return) {
      if (node.tag === 10 && node.memoizedProps?.value !== undefined) result.push({ type: node.type, value: node.memoizedProps.value });
    }
    return result;
  }
  function service(source) {
    const entry = providers(source || pageSource()).find(p => typeof p.value?.forkConversation === 'function');
    if (!entry) throw new Error('Antigravity conversation service is unavailable');
    return entry.value;
  }
  function wrap(child, element) {
    return providers(element).reduce((tree, p) => B.createElement(p.type, { value: p.value }, tree), child);
  }
  const pageSource = () => document.querySelector('[aria-label="Message input"],[data-agy-original-aria-label="Message input"]') || document.querySelector('a[href="/customizations"]') || document.querySelector('#root')?.firstElementChild || [...(document.body?.children || [])].find(el => el.id !== 'root' && !el.hasAttribute?.('data-agy-powertools-root') && !el.hasAttribute?.('data-agy-optics-el')) || document.body?.firstElementChild;
  const store = (list = providers(pageSource())) => list.map(p=>p.value?.store).find(s=>s?.getState&&s?.dispatch);
  const router = () => providers(pageSource()).map(p=>p.value).find(v=>typeof v?.navigate==='function'&&typeof v?.buildRouteTree==='function');
  const overview = () => providers(pageSource()).map(p=>p.value).find(v=>v?.cascadeId&&typeof v.togglePanel==='function'&&typeof v.setOverlayOpen==='function');
  const authService = () => providers(pageSource()).find(p=>p.value?.core?.authService)?.value?.core?.authService || null;
  const cloudCodeService = source => providers(source || pageSource()).find(p=>p.value?.core?.cloudCodeService)?.value?.core?.cloudCodeService || null;
  const commandsService = () => providers(pageSource()).find(p=>p.value?.core?.commandsService)?.value?.core?.commandsService || null;
  function retrieveUserQuotaSummary(force = false) {
    const wantForce = Boolean(typeof force === 'object' ? force?.forceRefresh : force);
    let svc = null;
    try { svc = (globalThis.__agyNativeAdapter?.service || service)(); } catch {}
    if (typeof svc?.retrieveUserQuotaSummary === 'function') {
      return svc.retrieveUserQuotaSummary(wantForce ? { forceRefresh: true } : {});
    }
    const cloud = cloudCodeService();
    if (typeof cloud?.retrieveUserQuotaSummary === 'function') {
      return cloud.retrieveUserQuotaSummary(wantForce);
    }
    if (!wantForce) {
      const cached = Object.values(store()?.getState?.()?.modelQuotaApi?.queries || {}).find(q => Array.isArray(q?.data?.groups))?.data;
      if (cached) return Promise.resolve({ response: cached });
    }
    throw new Error('Antigravity quota service is unavailable');
  }
  function canToggleAuxPane() {
    const cmd=commandsService();
    if(!cmd||typeof cmd.executeCommand!=='function')return false;
    return typeof cmd.hasHandler==='function'?Boolean(cmd.hasHandler('toggleAuxPane')):true;
  }
  function toggleAuxPane() {
    const cmd=commandsService();
    if(!cmd||typeof cmd.executeCommand!=='function')return false;
    if(typeof cmd.hasHandler==='function'&&!cmd.hasHandler('toggleAuxPane'))return false;
    cmd.executeCommand('toggleAuxPane');
    return true;
  }
  const EMPTY_CAPABILITY_MODELS = Object.freeze([]);
  let cachedCapabilityConfigs;
  let cachedCapabilityModels = EMPTY_CAPABILITY_MODELS;
  function capabilities() {
    const p=providers(pageSource()),s=store(p)?.getState(),context=p.find(p=>p.value?.cascadeContext)?.value;
    const model=context?.cascadeContext?.state?.selectedModel;
    const rawConfigs=s?.userStatus?.cascadeModelConfigData?.clientModelConfigs;
    if (rawConfigs !== cachedCapabilityConfigs) {
      cachedCapabilityConfigs = rawConfigs;
      cachedCapabilityModels = Array.isArray(rawConfigs) ? rawConfigs.map(m => {
        const label = String(m?.label || m?.displayName || m?.modelId || '').trim();
        const modelId = String(
          (typeof m?.modelId === 'string' && m.modelId)
          || (typeof m?.modelOrAlias?.value === 'string' && m.modelOrAlias.value)
          || (typeof m?.model === 'string' && m.model)
          || (typeof m?.id === 'string' && m.id)
          || ''
        ).trim();
        return { label: label || modelId, modelId: modelId || label };
      }).filter(m => m.label || m.modelId) : EMPTY_CAPABILITY_MODELS;
    }
    const rawTier=s?.userStatus?.userTier;
    const tier=rawTier&&typeof rawTier==='object'?{
      id:typeof rawTier.id==='string'?rawTier.id:'',
      name:typeof rawTier.name==='string'?rawTier.name:'',
      ...(typeof rawTier.description==='string'&&rawTier.description?{description:rawTier.description}:{}),
      ...(typeof rawTier.upgradeSubscriptionText==='string'&&rawTier.upgradeSubscriptionText?{upgradeSubscriptionText:rawTier.upgradeSubscriptionText}:{}),
      ...(typeof rawTier.upgradeSubscriptionUri==='string'&&rawTier.upgradeSubscriptionUri?{upgradeSubscriptionUri:rawTier.upgradeSubscriptionUri}:{})
    }:null;
    return {email:s?.userStatus?.email||'',name:s?.userStatus?.name||'',avatarUrl:s?.userStatus?.profilePictureUrl||'',subscription:globalThis.__agyDashboard?.subscriptionIdentity(rawTier),plan:rawTier?.name||'',planId:rawTier?.id||'',...(tier?{tier}:{}),models:cachedCapabilityModels,model:model?.label||'',contextOptions:model?.contextWindowOptions||[],
      contextSelectionEnabled:!!p.find(p=>p.value?.getCache&&p.value?.featureNames)?.value.get('contextWindowSelector')?.enabled};
  }
  // Only an https sign-in link is ever surfaced to the UI.
  const loginAuthUrl = snap => typeof snap?.authUrl === 'string' && /^https:\/\//i.test(snap.authUrl.trim()) ? snap.authUrl.trim() : '';
  function loginUrl() {
    try { return loginAuthUrl(authService()?.getLoginSessionSnapshot?.()); } catch { return ''; }
  }
  function onLoginUrlChange(cb) {
    try {
      const sub = authService()?.onDidChangeLoginSession?.(snap => cb(loginAuthUrl(snap)));
      return () => { try { typeof sub === 'function' ? sub() : sub?.dispose?.(); } catch {} };
    } catch { return () => {}; }
  }
  async function cancelAccountLogin() {
    try { await authService()?.cancelLogin?.(); return true; } catch { return false; }
  }
  async function startAccountLogin() {
    const auth=authService();
    if(!auth||typeof auth.loginWithRedirect!=='function')throw new Error('当前客户端不支持发起登录');
    await auth.loginWithRedirect({});
    await auth.refreshUserStatus?.().catch(()=>{});
    await auth.checkCurrentAuthStatus?.().catch(()=>{});
    const cap=capabilities();
    return {ok:true,email:cap.email,name:cap.name};
  }
  function extractContextUsage(state, conversationId) {
    const usage = state?.conversationId === conversationId ? state?.contextWindowUsage : null;
    if (!usage || !Number.isSafeInteger(usage.estimatedTokensUsed) || usage.estimatedTokensUsed < 0) return null;
    if (!Number.isSafeInteger(usage.maxContextTokens) || usage.maxContextTokens <= 0) return null;
    const tokenGroups = (Array.isArray(usage.tokenGroups) ? usage.tokenGroups : [])
      .filter(g => typeof g?.name === 'string' && g.name.trim() && Number.isSafeInteger(g.numTokens) && g.numTokens >= 0)
      .map(g => ({ name: g.name.trim(), numTokens: g.numTokens }));
    return {
      estimatedTokensUsed: usage.estimatedTokensUsed,
      maxContextTokens: usage.maxContextTokens,
      ...(tokenGroups.length ? { tokenGroups } : {})
    };
  }
  function resolveAgentProvider(conversationId, rootEl = null) {
    if (!conversationId) return null;
    const candidates = [];
    if (rootEl) candidates.push(rootEl);
    if (typeof document?.querySelectorAll === 'function') {
      candidates.push(
        ...document.querySelectorAll('[data-testid="model-selector-trigger"]'),
        ...document.querySelectorAll('[aria-label="Message input"],[data-agy-original-aria-label="Message input"]')
      );
    }
    const fallbackRoot = pageSource();
    if (fallbackRoot) candidates.push(fallbackRoot);
    for (const el of candidates) {
      for (const p of providers(el)) {
        const val = p.value;
        if (val?.getAgentStates && typeof val.peek === 'function') {
          const handle = val.peek(conversationId);
          if (handle?.getState?.()?.conversationId === conversationId) return handle;
        }
        const provider = val?.cascadeContext?.state?.agentStateProvider;
        if (provider?.getState?.()?.conversationId === conversationId) return provider;
      }
    }
    return null;
  }
  function liveContextUsage(conversationId) {
    if (!conversationId) return null;
    const handle = resolveAgentProvider(conversationId);
    return handle ? extractContextUsage(handle.getState?.(), conversationId) : null;
  }
  function mountedAgentProviders() {
    if (disposed) return [];
    const byCid = new Map();
    const addEntry = (rawCid, provider, selectedModel = null) => {
      if (!provider || typeof provider.getState !== 'function') return;
      let st = null;
      try { st = provider.getState(); } catch {}
      const cid = String(rawCid || st?.conversationId || '').trim();
      if (!cid) return;
      const model = selectedModel && typeof selectedModel === 'object' ? selectedModel : null;
      const prev = byCid.get(cid);
      if (prev) {
        if (!prev.selectedModel && model) prev.selectedModel = model;
        return;
      }
      byCid.set(cid, { conversationId: cid, provider, selectedModel: model });
    };
    try {
      const provided = providers(pageSource());
      const pageCtx = provided.find(p => p.value?.cascadeContext)?.value?.cascadeContext;
      const pageModel = pageCtx?.state?.selectedModel || null;
      const pageCid = String(pageCtx?.state?.conversationId || pageCtx?.cascadeId || '').trim();
      const registry = provided.find(p => typeof p.value?.getAgentStates === 'function')?.value;
      const states = registry?.getAgentStates?.();
      if (states && typeof states.entries === 'function') {
        for (const [key, entry] of states.entries()) {
          const provider = entry?.provider || (typeof entry?.getState === 'function' ? entry : null);
          addEntry(typeof key === 'string' ? key : '', provider, entry?.selectedModel || null);
        }
      } else if (states && typeof states.values === 'function') {
        for (const entry of states.values()) {
          const provider = entry?.provider || (typeof entry?.getState === 'function' ? entry : null);
          addEntry('', provider, entry?.selectedModel || null);
        }
      }
      if (pageCid && pageModel && byCid.has(pageCid) && !byCid.get(pageCid).selectedModel) {
        byCid.get(pageCid).selectedModel = pageModel;
      }
      for (const p of provided) {
        const cc = p.value?.cascadeContext;
        const prov = cc?.state?.agentStateProvider;
        if (prov) addEntry(cc?.state?.conversationId || cc?.cascadeId || '', prov, cc?.state?.selectedModel || null);
      }
    } catch {}
    try {
      if (typeof document?.querySelectorAll === 'function') {
        const domEls = [
          ...document.querySelectorAll('[data-testid="model-selector-trigger"]'),
          ...document.querySelectorAll('[aria-label="Message input"],[data-agy-original-aria-label="Message input"]')
        ];
        for (const el of domEls) {
          try {
            if (!el || el.isConnected === false) continue;
            const elProviders = providers(el);
            const elCtx = elProviders.find(p => p.value?.cascadeContext)?.value?.cascadeContext;
            const elModel = elCtx?.state?.selectedModel || null;
            const frame = el.closest?.('.surface-composer,.surface-composer-card');
            let cid = el.closest?.('[data-cascade-id]')?.dataset?.cascadeId
              || composerCascadeId(el)
              || (frame ? composerCascadeId(frame) : '')
              || elCtx?.cascadeId
              || elCtx?.state?.conversationId
              || '';
            if (!cid && elCtx?.state?.agentStateProvider) {
              try { cid = elCtx.state.agentStateProvider.getState?.()?.conversationId || ''; } catch {}
            }
            cid = String(cid || '').trim();
            if (!cid) continue;
            const existing = byCid.get(cid);
            if (existing) {
              if (!existing.selectedModel && elModel && typeof elModel === 'object') existing.selectedModel = elModel;
              continue;
            }
            const directProvider = elCtx?.state?.agentStateProvider;
            let provider = null;
            if (directProvider && typeof directProvider.getState === 'function') {
              try {
                if (directProvider.getState()?.conversationId === cid) provider = directProvider;
              } catch {}
            }
            if (!provider) provider = resolveAgentProvider(cid, el);
            if (provider) addEntry(cid, provider, elModel);
          } catch {}
        }
      }
    } catch {}
    return [...byCid.values()];
  }
  const composerWatchers = new Map();
  const agentChangeListeners = new Set();
  function syncComposerActivityWatchers() {
    if (disposed || typeof document?.querySelectorAll !== 'function') return;
    const seenFrames = new Set();
    for (const model of document.querySelectorAll('[data-testid="model-selector-trigger"]')) {
      const frame = model.closest?.('.surface-composer,.surface-composer-card');
      const cid = model.closest?.('[data-cascade-id]')?.dataset?.cascadeId || (frame ? composerCascadeId(frame) : '');
      if (!frame || !cid) continue;
      const agent = resolveAgentProvider(cid, model);
      if (!agent || typeof agent.onDidChange !== 'function') continue;
      seenFrames.add(frame);
      const prev = composerWatchers.get(frame);
      if (prev && prev.agent === agent && prev.cid === cid) continue;
      prev?.dispose();
      let lastRunning = null, lastUsageSig = '';
      const apply = notify => {
        const st = agent.getState?.();
        const running = Boolean(st?.conversationId === cid && (st.status === 2 || st.status === 4));
        frame.toggleAttribute?.('data-agy-processing', running);
        const card = frame.classList?.contains?.('surface-composer-card') ? frame : frame.closest?.('.surface-composer-card');
        if (card && card !== frame) card.toggleAttribute?.('data-agy-processing', running);
        const cu = extractContextUsage(st, cid);
        const usageSig = cu ? `${cu.estimatedTokensUsed}/${cu.maxContextTokens}/${cu.tokenGroups?.length || 0}` : '';
        const changed = lastRunning !== null && (running !== lastRunning || usageSig !== lastUsageSig);
        lastRunning = running;
        lastUsageSig = usageSig;
        if (notify && changed) {
          for (const fn of agentChangeListeners) { try { fn(cid, running); } catch {} }
        }
      };
      const sub = agent.onDidChange(() => apply(true));
      apply(false);
      composerWatchers.set(frame, {
        agent,
        cid,
        dispose() {
          try { typeof sub === 'function' ? sub() : sub?.dispose?.(); } catch {}
          frame.removeAttribute?.('data-agy-processing');
          const card = frame.classList?.contains?.('surface-composer-card') ? frame : frame.closest?.('.surface-composer-card');
          if (card && card !== frame) card.removeAttribute?.('data-agy-processing');
        }
      });
    }
    for (const [frame, w] of composerWatchers) {
      if (!seenFrames.has(frame) || frame.isConnected === false) {
        w.dispose();
        composerWatchers.delete(frame);
      }
    }
  }
  function onAgentStateChange(listener) {
    if (typeof listener !== 'function') return () => {};
    agentChangeListeners.add(listener);
    syncComposerActivityWatchers();
    return () => { agentChangeListeners.delete(listener); };
  }
  function executionState(conversationId) {
    if(!conversationId)return null;
    const handle=resolveAgentProvider(conversationId);
    let state=handle?.getState?.()||null;
    if(!state||state.conversationId!==conversationId){
      const inputs=typeof document?.querySelectorAll==='function'?[...document.querySelectorAll('[aria-label="Message input"],[data-agy-original-aria-label="Message input"]')]:[];
      for(const el of inputs){
        const candidate=providers(el).find(p=>p.value?.cascadeContext)?.value?.cascadeContext?.state?.agentStateProvider?.getState?.();
        if(candidate?.conversationId===conversationId){state=candidate;break;}
      }
    }
    if(!state||state.conversationId!==conversationId){
      const fallback=providers(pageSource()).find(p=>p.value?.cascadeContext)?.value?.cascadeContext?.state?.agentStateProvider?.getState?.();
      if(fallback?.conversationId===conversationId)state=fallback;
    }
    const contextUsage=extractContextUsage(state,conversationId);
    const turnStartStepIndex=state?.turns?.at(-1)?.startStepIndex;
    if(!state||!Number.isInteger(turnStartStepIndex))return contextUsage?{conversationId,status:state?.status||1,contextUsage}:null;
    let live=null,isSystemTurn=false,userTurnStartStepIndex=null,lastStepIndex=null;
    try{
      const slice=state?.trajectorySlice;
      const steps=Array.isArray(slice?.stepsInSlice)?slice.stepsInSlice:null;
      if(steps&&steps.length){
        const baseIdx=Number(slice?.stepsSlice?.startIndex||0);
        lastStepIndex=baseIdx+steps.length-1;
        const startStep=steps[turnStartStepIndex-baseIdx]||null;
        const startCase=String(startStep?.step?.case||'');
        if(startCase&&startCase!=='userInput')isSystemTurn=true;
        if(startCase==='userInput'){
          userTurnStartStepIndex=turnStartStepIndex;
        }else if(Array.isArray(state?.turns)){
          for(let i=state.turns.length-1;i>=0;i--){
            const idx=state.turns[i]?.startStepIndex;
            if(!Number.isInteger(idx))continue;
            const st=steps[idx-baseIdx];
            if(!st)break;
            if(st?.step?.case==='userInput'){userTurnStartStepIndex=idx;break;}
          }
        }
        const turnTail=steps.filter((_,idx)=>baseIdx+idx>=turnStartStepIndex);
        const last=turnTail.at(-1)||null;
        if(last){
          const inFlightStep=turnTail.some(s=>s?.status===1||s?.status===2||s?.status===8||s?.status===9||s?.status===11);
          const waiting=turnTail.some(s=>s?.status===9);
          const lastCase=String(last?.step?.case||'');
          const lastStatus=Number(last?.status||0);
          const val=last?.step?.value||{};
          const toolCalls=Array.isArray(val.toolCalls)?val.toolCalls:[];
          const toolName=String(last?.metadata?.toolCall?.name||toolCalls.at(-1)?.name||'').trim();
          const errObj=lastCase==='errorMessage'?(val.error||val):null;
          const errorText=errObj?String(errObj.userErrorMessage||errObj.shortError||errObj.message||'').trim().slice(0,180):'';
          const gens=Array.isArray(slice?.generatorMetadatasInSlice)?slice.generatorMetadatasInSlice:[];
          const lastGen=gens.at(-1);
          const genError=lastGen?.error?String(lastGen.error).trim().slice(0,180):'';
          live={
            waiting,
            inFlightStep,
            lastCase,
            lastStatus,
            hasThinking:Boolean(typeof val.thinking==='string'&&val.thinking.trim()),
            hasResponse:Boolean(typeof val.response==='string'&&val.response.trim()),
            toolCallCount:toolCalls.length,
            toolName,
            errorText,
            genError,
            // Streaming text grows inside one step, so its length counts as progress too.
            progressSig:`${lastStepIndex}:${lastStatus}:${toolCalls.length}:${String(val.response||'').length}:${String(val.thinking||'').length}`
          };
        }
      }
    }catch{}
    const summary=store()?.getState?.()?.trajectorySummaries?.summaries?.[conversationId];
    const notFullyIdle=Boolean(summary?.notFullyIdle);
    const backgroundTaskCount=Number(summary?.backgroundTaskCount)||0;
    const waitingStepsCount=Array.isArray(summary?.waitingSteps)?summary.waitingSteps.length:0;
    const hasRunningSubagents=Boolean(summary?.hasRunningSubagents);
    const activeSubagents=subagents(conversationId)
      .filter(s=>s.status==='running'||s.status==='stopping')
      .map(s=>({title:s.title,status:s.status}));
    return {
      conversationId,status:state.status,turnStartStepIndex,terminationReason:state.executorMetadata?.terminationReason,
      ...(Number.isInteger(lastStepIndex)?{lastStepIndex}:{}),
      ...(isSystemTurn?{isSystemTurn:true}:{}),
      ...(Number.isInteger(userTurnStartStepIndex)&&userTurnStartStepIndex!==turnStartStepIndex?{userTurnStartStepIndex}:{}),
      ...(notFullyIdle?{notFullyIdle:true}:{}),
      ...(backgroundTaskCount>0?{backgroundTaskCount}:{}),
      ...(waitingStepsCount>0?{waitingStepsCount}:{}),
      ...(hasRunningSubagents?{hasRunningSubagents:true}:{}),
      ...(activeSubagents.length?{activeSubagents}:{}),
      ...(contextUsage?{contextUsage}:{}),
      ...(live?{live}:{})
    };
  }
  function viewedCascadeIds(activeId='') {
    const ids=new Set();
    if(activeId)for(const part of String(activeId).split(',')){const clean=part.trim();if(clean)ids.add(clean);}
    const s=store()?.getState?.();
    const summaries=s?.trajectorySummaries?.summaries;
    const root=s?.multiConvoLayout?.rootNode;
    if(root?.type==='split'&&Array.isArray(root.children)){
      const leaves=[],walk=n=>{if(!n)return;if(n.type==='pane'&&n.cascadeId)leaves.push(n.cascadeId);else if(Array.isArray(n.children))n.children.forEach(walk);};
      walk(root);
      if(!ids.size||leaves.some(cid=>ids.has(cid)))for(const cid of leaves)ids.add(cid);
    }else if(root?.type==='pane'&&root.cascadeId&&(!ids.size||summaries?.[root.cascadeId]?.trajectoryType===22)){
      ids.add(root.cascadeId);
    }
    for(const pid of [...ids]){
      const scopeKey=`cascadeId:${pid}`;
      if(s?.auxPane?.openByScope?.[scopeKey]===false||s?.sidePanel?.conversationPanes?.[pid]?.isPaneOpen===false)continue;
      const view=s?.sidePanelV2?.conversationPanes?.[pid]||s?.sidePanelV2?.viewsByTreeKey?.[scopeKey];
      const tabs=Array.isArray(view?.tabs)?view.tabs:[];
      const sqTab=(view?.activeTabId&&tabs.find(t=>t?.id===view.activeTabId))||(tabs.length===1?tabs[0]:null);
      const sqId=sqTab?.content?.sideQuestionView?.cascadeId;
      if(sqId)ids.add(sqId);
    }
    return ids;
  }
  function unreadCount(activeId='',focused=true) {
    const s=store()?.getState?.();
    const summaries=s?.trajectorySummaries?.summaries;
    if(!summaries||typeof summaries!=='object')return 0;
    const localViewed=s?.conversation?.localLastViewedTimes||{};
    const viewedIds=focused?viewedCascadeIds(activeId):new Set();
    let count=0;
    for(const [id,summary] of Object.entries(summaries)){
      if(!summary||summary.annotations?.archived||summary.notFullyIdle)continue;
      if(summary.parentConversationId||Number(summary.nestingDepth||0)>0)continue;
      if(summary.annotations?.markedAsUnread){count++;continue;}
      if(viewedIds.has(id))continue;
      const modified=Number(summary.lastModifiedTime?.seconds||0);
      const viewed=Math.max(Number(summary.annotations?.lastUserViewTime?.seconds||0),Number(localViewed[id]||0));
      if(modified>0&&viewed>0&&modified>viewed)count++;
    }
    return count;
  }
  function extractWorkspaceUriFromSummary(summary) {
    const meta=summary?.trajectoryMetadata||summary||{};
    const ws=Array.isArray(meta.workspaces)?meta.workspaces[0]:null;
    const candidates=[
      ws?.workspaceFolderAbsoluteUri,
      ws?.gitRootAbsoluteUri,
      ws?.absoluteUri,
      meta.workspaceFolderAbsoluteUri,
      meta.cwdUri,
      meta.workingDirectoryUri,
      summary?.workspaceFolderAbsoluteUri
    ];
    for(const item of candidates){
      if(typeof item==='string'&&item.trim().startsWith('file://'))return item.trim();
    }
    return '';
  }
  function workspaceNameFromUri(uri) {
    if(!uri)return '';
    try{
      const clean=decodeURIComponent(String(uri).split('#')[0].split('?')[0]).replace(/[\\/]+$/,'');
      const seg=clean.split(/[\\/]/).filter(Boolean).pop()||'';
      return seg;
    }catch{return '';}
  }
  function workspaceUri(conversationId='',source=null) {
    const s=store()?.getState?.();
    if(conversationId){
      const sum=s?.trajectorySummaries?.summaries?.[conversationId];
      const rawPid=String(sum?.trajectoryMetadata?.projectId||sum?.projectId||'').trim();
      if(activeProjectMoveRequests.get(conversationId)?.projectId==='outside-of-project'||rawPid==='outside-of-project')return '';
      const fromSummary=extractWorkspaceUriFromSummary(sum);
      if(fromSummary)return fromSummary;
    }else if(typeof location!=='undefined'&&location.search){
      try{
        const projectId=new URLSearchParams(location.search).get('project')?.trim()||'';
        const summaries=projectId&&projectId!=='outside-of-project'?s?.trajectorySummaries?.summaries:null;
        if(summaries&&typeof summaries==='object'){
          let bestUri='',bestSec=-1;
          for(const summary of Object.values(summaries)){
            if(!summary)continue;
            const pid=String(summary.trajectoryMetadata?.projectId||summary.projectId||'').trim();
            if(pid!==projectId)continue;
            const uri=extractWorkspaceUriFromSummary(summary);
            if(!uri)continue;
            const sec=Number(summary.lastModifiedTime?.seconds||summary.trajectoryMetadata?.createdAt?.seconds||summary.createdTime?.seconds||0);
            if(sec>bestSec){bestSec=sec;bestUri=uri;}
          }
          if(bestUri)return bestUri;
        }
      }catch{}
    }
    const list=providers(source||pageSource());
    for(const entry of list){
      const st=entry?.value?.cascadeContext?.state||entry?.value;
      const fromCtx=extractWorkspaceUriFromSummary(st);
      if(fromCtx)return fromCtx;
    }
    return '';
  }
  function conversationDirectory(activeId='',focused=true) {
    if(btwSubtreeEnabled)hydrateBtwSummaries();
    const s=store()?.getState?.();
    const summaries=s?.trajectorySummaries?.summaries;
    if(!summaries||typeof summaries!=='object')return {projects:[],byId:{},subagentIds:[],parentById:{},running:[],unread:[]};
    const localViewed=s?.conversation?.localLastViewedTimes||{};
    const viewedIds=focused?viewedCascadeIds(activeId):new Set();
    const storeProjects=s?.projects?.projects||s?.workspaces?.workspaces||{};
    const byId={},subagentIds=[],parentById={},running=[],unread=[];
    const projectBuckets=new Map();
    for(const [id,summary] of Object.entries(summaries)){
      if(!summary)continue;
      const meta=summary.trajectoryMetadata||{};
      const isSubagent=Boolean(summary.parentConversationId||meta.parentConversationId||Number(summary.nestingDepth||meta.nestingDepth||0)>0);
      if(isSubagent){subagentIds.push(id);parentById[id]=String(summary.parentConversationId||meta.parentConversationId||'');continue;}
      const archived=Boolean(summary.annotations?.archived);
      const title=String(summary.annotations?.title||summary.summary||'').trim();
      const rawProjectId=String(meta.projectId||summary.projectId||'').trim();
      const isOutside=rawProjectId==='outside-of-project'||activeProjectMoveRequests.get(id)?.projectId==='outside-of-project';
      const projectId=isOutside?'outside-of-project':rawProjectId;
      const workspaceUri=isOutside?'':extractWorkspaceUriFromSummary(summary);
      const rawProj=!isOutside&&projectId?storeProjects?.[projectId]:null;
      const projectName=isOutside?'':String(rawProj?.name||rawProj?.title||workspaceNameFromUri(workspaceUri)||'').trim();
      const modifiedSec=Number(summary.lastModifiedTime?.seconds||meta.createdAt?.seconds||summary.createdTime?.seconds||0);
      const updatedAtMs=modifiedSec>0?modifiedSec*1000:0;
      const isRunning=Boolean(!summary.killed&&(summary.notFullyIdle||summary.status===2||summary.status===4));
      const viewedSec=Math.max(Number(summary.annotations?.lastUserViewTime?.seconds||0),Number(localViewed[id]||0));
      const isViewing=viewedIds.has(id);
      const isUnread=Boolean(!archived&&!isRunning&&(summary.annotations?.markedAsUnread||(!isViewing&&modifiedSec>0&&viewedSec>0&&modifiedSec>viewedSec)));
      const record={id,title,projectId,projectName,workspaceUri,archived,running:isRunning,unread:isUnread,viewing:isViewing,updatedAtMs};
      byId[id]=record;
      if(!archived&&isRunning)running.push(record);
      else if(!archived&&isUnread)unread.push(record);
      const pKey=projectId||(projectName?`name:${projectName}`:'');
      if(pKey&&projectName){
        let bucket=projectBuckets.get(pKey);
        if(!bucket){bucket={id:pKey,projectId,label:projectName,conversationIds:[],updatedAtMs:0};projectBuckets.set(pKey,bucket);}
        bucket.conversationIds.push(id);
        if(updatedAtMs>bucket.updatedAtMs)bucket.updatedAtMs=updatedAtMs;
      }
    }
    running.sort((a,b)=>(b.updatedAtMs-a.updatedAtMs)||a.id.localeCompare(b.id));
    unread.sort((a,b)=>(b.updatedAtMs-a.updatedAtMs)||a.id.localeCompare(b.id));
    const projects=[...projectBuckets.values()].sort((a,b)=>(b.updatedAtMs-a.updatedAtMs)||a.label.localeCompare(b.label));
    return {projects,byId,subagentIds,parentById,running,unread};
  }
  function subagents(conversationId='') {
    if(!conversationId)return [];
    const summaries=store()?.getState?.()?.trajectorySummaries?.summaries;
    if(!summaries||typeof summaries!=='object')return [];
    const byId=new Map(Object.entries(summaries));
    const belongs=id=>{
      let cur=id;
      for(let depth=0;depth<8&&cur;depth++){
        const item=byId.get(cur);
        const meta=item?.trajectoryMetadata;
        const parent=meta?.parentConversationId||item?.parentConversationId||'';
        const root=meta?.rootConversationId||'';
        if(parent===conversationId||root===conversationId)return true;
        if(!parent||parent===cur)break;
        cur=parent;
      }
      return false;
    };
    const out=[];
    for(const [id,entry] of byId){
      if(!entry||id===conversationId||!belongs(id))continue;
      const meta=entry.trajectoryMetadata||{};
      const spec=meta.subagentSpec||{};
      const createdSec=Number(meta.createdAt?.seconds||entry.createdTime?.seconds||0);
      const modifiedSec=Number(entry.lastModifiedTime?.seconds||0);
      const status=entry.killed?'killed':(entry.status===2||entry.status===4)?'running':entry.status===3?'stopping':'done';
      out.push({
        id,
        parentId:meta.parentConversationId||entry.parentConversationId||'',
        depth:Number(meta.nestingDepth||entry.nestingDepth||1),
        typeName:String(spec.typeName||'').trim(),
        role:String(spec.role||'').trim(),
        title:String(spec.role||entry.summary||spec.typeName||'Subagent').trim(),
        status,
        stepCount:Number(entry.stepCount||0),
        createdAtMs:createdSec>0?createdSec*1000:null,
        lastModifiedAtMs:modifiedSec>0?modifiedSec*1000:null
      });
    }
    return out.sort((a,b)=>(a.depth-b.depth)||((a.createdAtMs||0)-(b.createdAtMs||0))||a.id.localeCompare(b.id));
  }
  function openSubagent(id='') {
    if(!id||typeof document==='undefined')return false;
    for(const node of document.querySelectorAll('[data-testid="subagent-node"][data-cascade-id]')){
      if(node.dataset?.cascadeId===id){node.click();return true;}
    }
    const r=router();
    if(r?.navigate){void r.navigate({to:`/c/${id}`});return true;}
    return false;
  }
  function composerCascadeId(element) {
    for(let n=fiber(element);n;n=n.return){
      const p=n.memoizedProps;
      const id=p?.conversationId||p?.effectiveCascadeId||p?.cascadeId||p?.value?.cascadeId||p?.value?.cascadeContext?.cascadeId||p?.value?.cascadeContext?.state?.conversationId;
      if(typeof id==='string'&&id)return id;
    }
    return '';
  }
  function fileTreeEntry(element) {
    const row=element?.closest?.('[role="treeitem"]');
    if(!row)return null;
    for(let node=fiber(row),depth=0;node&&depth<6;node=node.return,depth++){
      const entry=node.memoizedProps?.entry;
      if(entry&&typeof entry.uri==='string'&&entry.uri.startsWith('file://')){
        return {uri:entry.uri,isDirectory:entry.fileType===2};
      }
    }
    const iconEl=row.querySelector?.('[data-testid="file-tree-node-icon"]');
    if(iconEl){
      for(let node=fiber(iconEl)?.child,depth=0;node&&depth<6;node=node.child,depth++){
        const p=node.memoizedProps;
        if(p&&typeof p.uri==='string'&&p.uri.startsWith('file://')){
          return {uri:p.uri,isDirectory:Boolean(p.isDirectory)};
        }
      }
    }
    return null;
  }
  function findComposer(sourceEl, {exact=false} = {}) {
    const anchors=[];
    const scopedView=sourceEl?.closest?.('[data-testid="conversation-view"]');
    const scopedInput=scopedView?.querySelector?.('[data-testid="agent-input-box"],[aria-label="Message input"],[data-agy-original-aria-label="Message input"]');
    if(scopedInput)anchors.push(scopedInput);
    if(sourceEl)anchors.push(sourceEl);
    const activeEl=typeof document!=='undefined'?document.activeElement:null;
    const activeInput=activeEl?.closest?.('[data-testid="agent-input-box"]');
    if(activeInput)anchors.push(activeInput);
    const mainInput=typeof document!=='undefined'
      ?(document.querySelector('[data-testid="conversation-view"] [data-testid="agent-input-box"]')
        ||document.querySelector('[data-testid="agent-input-box"]')
        ||pageSource())
      :null;
    if(mainInput)anchors.push(mainInput);
    for(const anchor of anchors){
      const list=providers(anchor);
      const ibCtx=list.find(p=>p.value?.inputBoxRef&&typeof p.value?.getLexicalEditor==='function')?.value;
      const chatCtx=list.find(p=>p.value?.inputBoxRef?.current)?.value;
      const box=ibCtx?.inputBoxRef?.current||chatCtx?.inputBoxRef?.current;
      const editor=box?.lexicalRef?.current||ibCtx?.getLexicalEditor?.();
      if(exact&&(!editor||(editor.getRootElement?.()||editor._rootElement)!==sourceEl))continue;
      if(box||editor)return {box,editor};
    }
    return null;
  }
  function isNestedComposer(element) {
    if(!element)return false;
    if(element.closest?.('[data-testid*="side-question"],[data-testid*="subagent"]'))return true;
    for(let node=fiber(element);node;node=node.return){
      const p=node.memoizedProps;
      const v=p?.value;
      if(p?.draftSideQuestionParentId||p?.sideQuestionOwnerId||p?.isSubagent===true)return true;
      if(v&&typeof v==='object'&&(v.draftSideQuestionParentId||v.sideQuestionOwnerId||v.isSubagent===true))return true;
    }
    return false;
  }
  function buildPlainLexicalJson(text='') {
    const val=String(text||'');
    return JSON.stringify({
      root:{
        children:[{
          children:val?[{detail:0,format:0,mode:'normal',style:'',text:val,type:'text',version:1}]:[],
          direction:null,format:'',indent:0,textFormat:0,textStyle:'paragraph',type:'paragraph',version:1
        }],
        direction:null,format:'',indent:0,type:'root',version:1
      }
    });
  }
  function getComposerText(sourceEl) {
    const target=findComposer(sourceEl);
    const rootEl=target?.editor?._rootElement||sourceEl?.querySelector?.('[contenteditable="true"]')||(sourceEl?.getAttribute?.('contenteditable')==='true'?sourceEl:null);
    if(rootEl&&typeof rootEl.textContent==='string')return rootEl.textContent;
    let out='';
    try{
      const json=target?.editor?.getEditorState?.()?.toJSON?.();
      const walk=node=>{
        if(!node||typeof node!=='object')return;
        if(typeof node.text==='string')out+=node.text;
        if(Array.isArray(node.children))for(const child of node.children)walk(child);
      };
      walk(json?.root);
    }catch{}
    return out;
  }
  function setComposerText(sourceEl, text='') {
    const target=findComposer(sourceEl);
    const editor=target?.editor;
    const val=String(text||'');
    if(editor?.setEditorState&&typeof IJ==='function'){
      try{
        editor.setEditorState(IJ(editor,buildPlainLexicalJson(val)));
        return true;
      }catch{}
    }
    const rootEl=editor?._rootElement||sourceEl?.querySelector?.('[contenteditable="true"]')||(sourceEl?.getAttribute?.('contenteditable')==='true'?sourceEl:null);
    if(rootEl){
      rootEl.textContent=val;
      if(typeof Event==='function'){
        try{rootEl.dispatchEvent(new Event('input',{bubbles:true}));}catch{}
      }
      return true;
    }
    return false;
  }
  function fileMentionScope(node) {
    if (node?.type !== 'contextScopeItemMention' && node?.type !== 'beautifulMention') return null;
    try {
      const raw = JSON.parse(node.data?.data || '');
      for (const kind of ['file', 'directory']) {
        const value = raw?.scopeItem?.case === kind ? raw.scopeItem.value : raw?.[kind];
        if (typeof value?.absoluteUri === 'string') return { scopeItem: { case: kind, value } };
      }
    } catch {}
    return null;
  }
  function countFileMentions(editor, kind, uri) {
    const root = editor.getEditorState?.()?.toJSON?.()?.root;
    if (!root) throw new Error('无法确认输入框中的文件引用');
    const count = node => {
      const item = fileMentionScope(node)?.scopeItem;
      return Number(item?.case === kind && item.value.absoluteUri === uri)
        + (node.children || []).reduce((sum, child) => sum + count(child), 0);
    };
    return count(root);
  }
  async function attachFileToComposer(fileInfo, sourceEl, { exact = false } = {}) {
    if(!fileInfo||typeof fileInfo!=='object')throw new Error('文件信息无效');
    const target=findComposer(sourceEl,{exact});
    if(!target||(!target.box&&!target.editor))throw new Error('未找到可用的会话输入框');
    const {box,editor}=target;
    if(fileInfo.mode==='media'&&(fileInfo.file||fileInfo.base64)&&typeof box?.attachFiles==='function'&&typeof File==='function'){
      let file=fileInfo.file;
      if(!file){
        const raw=atob(fileInfo.base64);
        const bytes=new Uint8Array(raw.length);
        for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i);
        file=new File([bytes],fileInfo.name||'attachment',{type:fileInfo.mimeType||'application/octet-stream'});
      }
      const result=await box.attachFiles([file]);
      if(result===false||result?.ok===false)throw new Error('文件附件未添加');
      editor?.focus?.();
      box.getInputCardElement?.()?.scrollIntoView?.({behavior:'smooth',block:'nearest'});
      return {ok:true,mode:'media',name:fileInfo.name||''};
    }
    const uri=String(fileInfo.uri||'').trim();
    const isDir=Boolean(fileInfo.isDirectory||fileInfo.kind==='directory');
    if(editor&&uri){
      const kind=isDir?'directory':'file';
      const before=countFileMentions(editor,kind,uri);
      if(!isDir&&typeof MUa==='function')await MUa(editor,uri);
      else if(typeof Gy==='function'&&typeof Shd==='function')await Gy(editor,Shd(kind,uri));
      else throw new Error('当前输入框暂不支持直接引用该文件');
      if(countFileMentions(editor,kind,uri)<=before)throw new Error('文件引用未添加');
      try{
        editor.focus?.();
        box?.getInputCardElement?.()?.scrollIntoView?.({behavior:'smooth',block:'nearest'});
      }catch{}
      return {ok:true,mode:'mention',kind,name:fileInfo.name||''};
    }
    throw new Error('当前输入框暂不支持直接引用该文件');
  }
  function buildConversationScopeItem(conversationId, title = '', workspaceUri = '') {
    const bindings = globalThis.__agyNativeBindings;
    const schema = bindings?.commonSchemas?.ContextScopeItemSchema
      || bindings?.ctxSchema
      || I?.ContextScopeItemSchema
      || bindings?.I?.ContextScopeItemSchema;
    if (!schema) return null;
    const oneofs = Array.isArray(schema.oneofs) ? schema.oneofs : Object.values(schema.oneofs || {});
    const scopeOneof = oneofs.find(o => o?.name === 'scopeItem' || o?.localName === 'scopeItem') || oneofs[0];
    const candidateFields = Array.isArray(scopeOneof?.fields) && scopeOneof.fields.length
      ? scopeOneof.fields
      : (Array.isArray(schema.fields) ? schema.fields : []);
    const fieldName = f => String(f?.localName || f?.name || '');
    let convField = candidateFields.find(f =>
      /^(pastConversation|conversation|cascade|trajectory|chat)(Ref|Item|Summary|Context|History)?$/i.test(fieldName(f))
    );
    if (!convField) {
      convField = candidateFields.find(f => {
        const ln = fieldName(f);
        return !/subagent/i.test(ln) && /(conversation|cascade|trajectory)/i.test(ln);
      });
    }
    if (!convField) return null;
    const caseKey = fieldName(convField);
    if (convField.fieldKind === 'message' && convField.message) {
      const subFields = Array.isArray(convField.message.fields) ? convField.message.fields : [];
      const payload = {};
      for (const f of subFields) {
        const ln = fieldName(f);
        if (!ln) continue;
        if (/^(cascade|conversation|trajectory|chat)?id$/i.test(ln)) {
          payload[ln] = conversationId;
        } else if (/^(title|name|summary|label|displayName)$/i.test(ln)) {
          payload[ln] = title || conversationId;
        } else if (/uri$/i.test(ln)) {
          payload[ln] = /workspace/i.test(ln) ? (workspaceUri || '') : `conversation://${conversationId}`;
        } else if (/workspace/i.test(ln) && f.fieldKind === 'scalar') {
          if (workspaceUri) payload[ln] = workspaceUri;
        }
      }
      const subMsg = typeof Wb === 'function' ? Wb(convField.message, payload) : payload;
      return typeof Wb === 'function'
        ? Wb(schema, { scopeItem: { case: caseKey, value: subMsg } })
        : { scopeItem: { case: caseKey, value: subMsg } };
    }
    if (convField.fieldKind === 'scalar') {
      return typeof Wb === 'function'
        ? Wb(schema, { scopeItem: { case: caseKey, value: conversationId } })
        : { scopeItem: { case: caseKey, value: conversationId } };
    }
    return null;
  }
  async function attachConversationToComposer(convoInfo, sourceEl) {
    const id = String(convoInfo?.id || '').trim();
    if (!id) throw new Error('会话 ID 无效');
    const dirEntry = conversationDirectory()?.byId?.[id] || null;
    const summary = store()?.getState?.()?.trajectorySummaries?.summaries?.[id] || null;
    const title = String(
      convoInfo?.title ||
      dirEntry?.title ||
      summary?.annotations?.title ||
      summary?.summary ||
      ''
    ).trim();
    const workspaceUri = String(
      convoInfo?.workspaceUri ||
      dirEntry?.workspaceUri ||
      extractWorkspaceUriFromSummary(summary) ||
      ''
    ).trim();
    const anchor = sourceEl?.querySelector?.('[data-testid="agent-input-box"],[contenteditable="true"]') || sourceEl;
    const target = findComposer(anchor) || findComposer(sourceEl);
    if (!target || (!target.box && !target.editor)) {
      throw new Error('未找到可用的会话输入框');
    }
    const { box, editor } = target;
    if (editor && typeof Gy === 'function') {
      const scopeItem = buildConversationScopeItem(id, title, workspaceUri);
      if (scopeItem) {
        let beforeJson = '';
        try { beforeJson = JSON.stringify(editor.getEditorState?.()?.toJSON?.() || ''); } catch {}
        let inserted = false;
        try {
          Gy(editor, scopeItem);
          const afterJson = JSON.stringify(editor.getEditorState?.()?.toJSON?.() || '');
          inserted = Boolean(afterJson && afterJson !== beforeJson);
        } catch {}
        if (inserted) {
          editor.focus?.();
          box?.getInputCardElement?.()?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
          return { ok: true, mode: 'mention', kind: 'conversation', id, title };
        }
      }
    }
    const safeTitle = (title || id.slice(0, 8)).replace(/[\[\]()]/g, ' ').replace(/\s+/g, ' ').trim() || id.slice(0, 8);
    const token = `[${safeTitle}](conversation://${id}) `;
    if (editor?.getEditorState && editor?.setEditorState && typeof IJ === 'function') {
      try {
        const doc = editor.getEditorState()?.toJSON?.();
        if (doc?.root && Array.isArray(doc.root.children)) {
          const cloned = JSON.parse(JSON.stringify(doc));
          let targetPara = null;
          for (let i = cloned.root.children.length - 1; i >= 0; i--) {
            if (cloned.root.children[i]?.type === 'paragraph' && Array.isArray(cloned.root.children[i].children)) {
              targetPara = cloned.root.children[i];
              break;
            }
          }
          if (!targetPara) {
            targetPara = { children: [], direction: null, format: '', indent: 0, textFormat: 0, textStyle: 'paragraph', type: 'paragraph', version: 1 };
            cloned.root.children.push(targetPara);
          }
          const lastChild = targetPara.children[targetPara.children.length - 1];
          const needsLeadingSpace = targetPara.children.length > 0
            && !(lastChild?.type === 'text' && /\s$/.test(String(lastChild.text || '')));
          const piece = needsLeadingSpace ? ` ${token}` : token;
          targetPara.children.push({ detail: 0, format: 0, mode: 'normal', style: '', text: piece, type: 'text', version: 1 });
          editor.setEditorState(IJ(editor, JSON.stringify(cloned)));
          const updatedJson = JSON.stringify(editor.getEditorState()?.toJSON?.() || '');
          if (updatedJson.includes(`conversation://${id}`)) {
            editor.focus?.();
            box?.getInputCardElement?.()?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
            return { ok: true, mode: 'link', kind: 'conversation', id, title };
          }
        }
      } catch {}
    }
    const rootEl = editor?._rootElement || sourceEl?.querySelector?.('[contenteditable="true"]');
    if (editor?.focus) editor.focus();
    else rootEl?.focus?.();
    if (rootEl && typeof window !== 'undefined' && typeof document !== 'undefined') {
      try {
        const sel = window.getSelection?.();
        if (sel && (!sel.rangeCount || !rootEl.contains(sel.anchorNode))) {
          const range = document.createRange();
          range.selectNodeContents(rootEl);
          range.collapse(false);
          sel.removeAllRanges();
          sel.addRange(range);
        }
      } catch {}
      try { document.execCommand?.('insertText', false, token); } catch {}
    }
    const currentAfter = getComposerText(anchor);
    if (!currentAfter.includes(`conversation://${id}`)) {
      let hasRichNodes = false;
      try {
        const checkRich = node => {
          if (!node || typeof node !== 'object' || hasRichNodes) return;
          if (node.type && !['root', 'paragraph', 'text', 'linebreak'].includes(node.type)) {
            hasRichNodes = true;
            return;
          }
          if (Array.isArray(node.children)) for (const ch of node.children) checkRich(ch);
        };
        checkRich(editor?.getEditorState?.()?.toJSON?.()?.root);
      } catch {}
      if (!hasRichNodes) {
        const prev = currentAfter;
        setComposerText(anchor, prev ? `${prev.trimEnd()} ${token}` : token);
      }
    }
    box?.getInputCardElement?.()?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    return { ok: true, mode: 'link', kind: 'conversation', id, title };
  }
  let originalSend,wrappedSend,sendService,originalResolve,originalSegmentRender,stageSegmentRender,originalSidebarItems,wrappedSidebarItems,originalSidebarData,wrappedSidebarData,originalProjectHeader,wrappedProjectHeader,originalScopePill,wrappedScopePill;
  let contextLimit=0,stageUpdatesEnabled=false,goalBarEnabled=false,inlineImagesEnabled=false,prefixLockEnabled=false,cacheKeepAliveEnabled=false,runtimeEnabled=true,sidebarProjectLimit=0,sidebarProjectPinEnabled=false,sidebarEmptyProjectsEnabled=false,sidebarDrawersEnabled=false,sidebarForceExpandAll=false;
  const sidebarCollapsedProjects=new Set(),sidebarExpandedProjects=new Set(),sidebarProjectCounts=new Map();
  let sidebarLoosePinnedCount=0;
  let pendingEdit=null,keepAliveInFlightCid='',keepAliveSendingCid='';
  const TAIL_CTX_PROVIDER='__agy_tail_ctx__';
  const frozenPlannerSnapshots=new Map(),lastRequestTemplates=new Map();
  let latestRequestTemplate=null;
  const conversationGoals=new Map(),goalDetectListeners=new Set();
  const editListeners=new Set(),notifyEdit=()=>{for(const listener of editListeners)listener(pendingEdit);};
  function onEditChange(listener){editListeners.add(listener);return()=>editListeners.delete(listener);}
  function onGoalDetected(listener){goalDetectListeners.add(listener);return()=>goalDetectListeners.delete(listener);}
  function extractItemsPlainText(items){
    if(!Array.isArray(items))return '';
    return items.map(item=>item?.chunk?.case==='text'?String(item.chunk.value||''):'').join('').trim();
  }
  // Long pastes are sent as "[Pasted text #N]" refs plus a trailing appendix of their bodies; goals keep only the refs.
  const PASTE_APPENDIX_RE=/\n\n---\n\[Pasted text #\d+[\s\S]*$/;
  function userMessageText(element){
    const msg=userMessage(element);
    if(!msg?.step?.items)return '';
    return extractItemsPlainText(msg.step.items).replace(/^\/goal\b\s*/i,'').replace(PASTE_APPENDIX_RE,'').trim();
  }
  async function cancelInvocation(cascadeId){
    if(!cascadeId)return false;
    try{await (sendService||service())?.cancelCascadeInvocation?.({cascadeId});return true;}catch{return false;}
  }
  async function sendPlainUserMessage(cascadeId,text,{allowComposerFallback=false,preferService=false}={}){
    if(!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(cascadeId||''))return false;
    const prompt=String(text||'').trim();
    if(!prompt)return false;
    if(pendingEdit?.cascadeId===cascadeId){
      if(!allowComposerFallback)return false;
      cancelEdit({restoreDraft:true});
    }
    installRequestOverrides();
    const item=(typeof I==='object'&&I?.TextOrScopeItemSchema&&typeof Wb==='function')
      ?Wb(I.TextOrScopeItemSchema,{chunk:{case:'text',value:prompt}})
      :{chunk:{case:'text',value:prompt}};
    const candidates=typeof document!=='undefined'?[
      ...(document.querySelectorAll?.('.surface-composer-card,[data-testid="agent-input-box"],[data-testid="user-input-step"]')||[]),
      pageSource()
    ].filter(Boolean):[];
    let fallbackChatCtx=null;
    for(const el of candidates){
      const list=providers(el);
      const chatCtx=list.find(p=>typeof p.value?.sendMessage==='function')?.value;
      if(!chatCtx)continue;
      const ctxCid=chatCtx.cascadeContext?.state?.conversationId
        ||list.find(p=>typeof p.value?.cascadeId==='string')?.value?.cascadeId
        ||'';
      if(ctxCid===cascadeId){
        await chatCtx.sendMessage({type:1,cascadeId,items:[item],media:[]});
        return true;
      }
      if(!fallbackChatCtx&&!isNestedComposer(el))fallbackChatCtx=chatCtx;
    }
    // Background senders reuse the last request the client itself sent, so the message keeps its model and settings.
    const tmpl=preferService?(lastRequestTemplates.get(cascadeId)||latestRequestTemplate):null;
    const templatedSvc=tmpl?.metadata?(sendService||service()):null;
    if(typeof templatedSvc?.sendUserCascadeMessage==='function'){
      let cfg=null;
      try{
        const base=tmpl.cascadeConfig||(typeof originalResolve==='function'?originalResolve():(typeof globalThis[hookNames.resolve]==='function'?globalThis[hookNames.resolve]():null));
        cfg=base&&typeof I==='object'&&I?.CascadeConfigSchema&&typeof Wb==='function'?Wb(I.CascadeConfigSchema,base):base;
      }catch{cfg=tmpl.cascadeConfig||null;}
      await templatedSvc.sendUserCascadeMessage({metadata:tmpl.metadata,...(tmpl.clientType!=null?{clientType:tmpl.clientType}:{}),...(cfg?{cascadeConfig:cfg}:{}),cascadeId,items:[item]});
      return true;
    }
    if(allowComposerFallback&&fallbackChatCtx){
      await fallbackChatCtx.sendMessage({type:1,cascadeId,items:[item],media:[]});
      return true;
    }
    const svc=sendService||service();
    if(typeof svc?.sendUserCascadeMessage==='function'){
      await svc.sendUserCascadeMessage({cascadeId,items:[item]});
      return true;
    }
    return false;
  }
  async function resumeGoalInvocation(cascadeId,text='继续推进当前目标'){
    const prompt=String(text||'').trim()||'继续推进当前目标';
    return sendPlainUserMessage(cascadeId,prompt,{allowComposerFallback:true});
  }
  async function sendChatMessage(cascadeId,text){
    return sendPlainUserMessage(cascadeId,text);
  }
  const goalGuardrailRules={
    run_tests:'Run relevant automated tests or verification commands and ensure they pass before declaring completion.',
    minimal_diff:'Make only the smallest necessary surgical changes; do not refactor unrelated code or formatting.',
    no_new_deps:'Do not introduce new third-party dependencies unless explicitly requested.',
    final_summary:'Include a concise summary of modified files and verification results upon completion.'
  };
  function buildGoalPromptRule(goal){
    if(!goal||typeof goal!=='object')return '';
    if(goal.status==='cleared'&&goal.clearedNative){
      return 'The user explicitly cancelled and cleared the previous /goal for this conversation. Include <!-- GOAL_CANCELLED --> in your response and follow only the latest user request.';
    }
    if(goal.status==='paused'&&goal.pausedNative){
      return 'The previous /goal for this conversation is currently paused. Include <!-- GOAL_CANCELLED --> in your response so automatic goal continuation stays paused, and address only the latest user request.';
    }
    if(goal.status==='active'&&goal.text){
      const checks=Array.isArray(goal.checklist)?goal.checklist.filter(it=>it&&typeof it.text==='string'&&it.text.trim()):[];
      const checklistBlock=checks.length?`\n\nAcceptance Checklist (every item must be satisfied before emitting <!-- GOAL_COMPLETE -->):\n${checks.map(it=>`- [${it.done?'x':' '}] ${it.text.trim()}`).join('\n')}`:'';
      const rails=Array.isArray(goal.guardrails)?goal.guardrails.map(id=>goalGuardrailRules[id]).filter(Boolean):[];
      const guardrailBlock=rails.length?`\n\nExecution Guardrails:\n${rails.map(rule=>`- ${rule}`).join('\n')}`:'';
      const pasteNote=/\[Pasted text #\d+/.test(goal.text)?'\n\nEach [Pasted text #N] above stands for text the user pasted in full into the message that set this goal; read it there.':'';
      return `Active Conversation Goal (treat this as the authoritative current objective, superseding any earlier /goal wording if edited):\n<GOAL>\n${goal.text}${checklistBlock}${guardrailBlock}${pasteNote}\n</GOAL>\nWork thoroughly until every requirement of this goal is fulfilled. Include <!-- GOAL_COMPLETE --> only when this exact goal is completely satisfied, or <!-- GOAL_CANCELLED --> if cancelled.`;
    }
    return '';
  }
  function activeRouteCascadeId(){
    try{return typeof location!=='undefined'?location.pathname?.match(/^\/c\/([a-zA-Z0-9_-]+)/)?.[1]||'':'';}catch{return '';}
  }
  function isHiddenTailItem(item){
    const sc=item?.chunk?.case==='item'?item.chunk.value?.scopeItem:(item?.scopeItem||null);
    return sc?.case==='dynamicContext'&&sc.value?.providerLabel===TAIL_CTX_PROVIDER;
  }
  function slashCommandNameOf(item){
    if(item?.chunk?.case==='slashCommand')return String(item.chunk.value?.name||item.chunk.value||'').trim();
    const sc=item?.chunk?.case==='item'?item.chunk.value?.scopeItem:(item?.scopeItem||null);
    if(sc?.case==='slashCommand')return String(sc.value?.info?.name||sc.value?.name||'').trim();
    return '';
  }
  function resolveNestedMessageSchema(parentSchema,fieldNames){
    if(!parentSchema)return null;
    if(parentSchema.field&&typeof parentSchema.field==='object'){
      for(const name of fieldNames){
        if(parentSchema.field[name]?.message)return parentSchema.field[name].message;
      }
    }
    if(Array.isArray(parentSchema.fields)){
      const hit=parentSchema.fields.find(f=>fieldNames.includes(f?.localName)||fieldNames.includes(f?.name));
      if(hit?.message)return hit.message;
    }
    return null;
  }
  function stripHiddenTailItems(items){
    return Array.isArray(items)?items.filter(it=>!isHiddenTailItem(it)):items;
  }
  function buildTailContextChunk(text){
    const body=String(text||'').trim();
    if(!body)return null;
    const schemas=globalThis.__agyNativeBindings?.commonSchemas||(typeof I==='object'?I:null);
    const dcInit={providerLabel:TAIL_CTX_PROVIDER,itemValue:body,itemLabel:'',uri:'',description:''};
    const dc=(schemas?.DynamicContextScopeItemSchema&&typeof Wb==='function')?Wb(schemas.DynamicContextScopeItemSchema,dcInit):dcInit;
    const csiInit={scopeItem:{case:'dynamicContext',value:dc}};
    const csi=(schemas?.ContextScopeItemSchema&&typeof Wb==='function')?Wb(schemas.ContextScopeItemSchema,csiInit):csiInit;
    const itemSchema=(typeof I==='object'&&I?.TextOrScopeItemSchema)||schemas?.TextOrScopeItemSchema||null;
    const chunkInit={chunk:{case:'item',value:csi}};
    return (itemSchema&&typeof Wb==='function')?Wb(itemSchema,chunkInit):chunkInit;
  }
  function resolveStaticPlannerFlags(cascadeId=''){
    if(prefixLockEnabled&&cascadeId&&frozenPlannerSnapshots.has(cascadeId)){
      return frozenPlannerSnapshots.get(cascadeId);
    }
    return {stageUpdates:stageUpdatesEnabled};
  }
  function collectTailPromptNotes(cascadeId='',inlineImagePromptOverride=null){
    if(!prefixLockEnabled)return '';
    const notes=[];
    const goalRule=goalBarEnabled&&cascadeId?buildGoalPromptRule(conversationGoals.get(cascadeId)):'';
    if(goalRule)notes.push(goalRule);
    const inlineImageRule=inlineImagesEnabled
      ?(inlineImagePromptOverride!==null?inlineImagePromptOverride:(globalThis.__agyInlineImages?.buildPromptSectionForCascade?.(cascadeId)||''))
      :'';
    if(inlineImageRule)notes.push(inlineImageRule);
    if(cacheKeepAliveEnabled){
      notes.push('Cache Keep-Alive Hint: When delegating a subagent task expected to run longer than 3.5 minutes, call schedule(DurationSeconds: 210, TimerCondition: "any") alongside it so the prompt cache stays warm (cancels at zero cost if the subagent replies earlier).');
    }
    return notes.join('\n\n');
  }
  function configureRequest(base,cascadeId='',inlineImagePromptOverride=null) {
    const config=tc(I.CascadeConfigSchema,base);
    if(contextLimit>0)config.checkpointConfig=Wb(I.CheckpointConfigSchema,{...config.checkpointConfig,maxTokenLimit:contextLimit,tokenThreshold:contextLimit});
    const targetCid=cascadeId||activeRouteCascadeId();
    const staticFlags=resolveStaticPlannerFlags(targetCid);
    if(staticFlags.stageUpdates){
      config.plannerConfig ||= Wb(I.CascadePlannerConfigSchema,{});
      config.plannerConfig.noToolExplanation=false;
      config.plannerConfig.noToolSummary=false;
    }
    const goalRule=(!prefixLockEnabled&&goalBarEnabled&&targetCid)?buildGoalPromptRule(conversationGoals.get(targetCid)):'';
    const inlineImageRule=(!prefixLockEnabled&&inlineImagesEnabled)
      ?(inlineImagePromptOverride!==null?inlineImagePromptOverride:(globalThis.__agyInlineImages?.buildPromptSectionForCascade?.(targetCid)||''))
      :'';
    // Stage updates, efficient IO and pragmatic coding ship as plugin rule files (rules/agy-max-*.md), not injected prompt sections.
    if(goalRule||inlineImageRule){
      config.plannerConfig ||= Wb(I.CascadePlannerConfigSchema,{});
      const prompts=config.plannerConfig.promptSectionCustomizationConfig||Wb(I.PromptSectionCustomizationConfigSchema,{});
      const names=['powertools_active_goal','powertools_inline_images'];
      prompts.appendPromptSections=[...(prompts.appendPromptSections||[]).filter(p=>!names.includes(p.title)),
        ...(goalRule?[Wb(I.PromptSectionSchema,{title:names[0],content:goalRule})]:[]),
        ...(inlineImageRule?[Wb(I.PromptSectionSchema,{title:names[1],content:inlineImageRule})]:[])];
      config.plannerConfig.promptSectionCustomizationConfig=prompts;
    }
    return config;
  }
  function hasActiveGoalOverrides(){
    if(!goalBarEnabled||!conversationGoals.size)return false;
    for(const g of conversationGoals.values()){
      if((g?.status==='active'&&g.text)||(g?.status==='cleared'&&g.clearedNative)||(g?.status==='paused'&&g.pausedNative))return true;
    }
    return false;
  }
  function detectOutgoingGoal(payload){
    if(!goalBarEnabled||!payload?.cascadeId)return null;
    const raw=extractItemsPlainText(payload.items);
    const hasSlash=/^\/goal(?:\s|$)/i.test(raw)||(Array.isArray(payload.items)&&payload.items.some(it=>/^\/?goal$/i.test(slashCommandNameOf(it))));
    if(!hasSlash)return null;
    const cleanText=raw.replace(/^\/goal\b\s*/i,'').replace(PASTE_APPENDIX_RE,'').trim()||'目标任务';
    const priorExec=executionState(payload.cascadeId);
    const activeAfterStepIndex=Math.max(priorExec?.lastStepIndex??-1,priorExec?.turnStartStepIndex??-1);
    const now=Date.now();
    const optimistic={text:cleanText,status:'active',startedAtMs:now,updatedAtMs:now,activeAfterStepIndex,custom:false,optimistic:true};
    conversationGoals.set(payload.cascadeId,optimistic);
    for(const fn of goalDetectListeners){try{fn(payload.cascadeId,optimistic);}catch{}}
    return optimistic;
  }
  function installRequestOverrides(source){
    try {
      const candidate=service(source);
      if(candidate&&candidate!==sendService){
        if(sendService&&originalSend&&sendService.sendUserCascadeMessage===wrappedSend){
          sendService.sendUserCascadeMessage=originalSend;
        }
        sendService=candidate;
        // A service copied from the wrapped one already carries wrappedSend; taking it as native would make it call itself forever.
        if(sendService.sendUserCascadeMessage!==wrappedSend){originalSend=sendService.sendUserCascadeMessage;wrappedSend=null;}
      }
    } catch { /* Conversation service may not be mounted yet (e.g. cold start or non-conversation route). */ }
    const hasConfigOverride=prefixLockEnabled||contextLimit>0||stageUpdatesEnabled||inlineImagesEnabled||hasActiveGoalOverrides();
    if(hookNames.contextScopePill&&typeof globalThis[hookNames.contextScopePill]==='function'){
      if((runtimeEnabled&&(prefixLockEnabled||globalThis.__agyLongPaste))||globalThis.__agyLongPaste?.hasDrafts){
        if(!originalScopePill){
          originalScopePill=globalThis[hookNames.contextScopePill];
          wrappedScopePill=function AgyTailHiddenScopePill(props){
            const dc=props?.item?.scopeItem?.case==='dynamicContext'?props.item.scopeItem.value:null;
            if(dc?.providerLabel===TAIL_CTX_PROVIDER)return null;
            const paste=globalThis.__agyLongPaste;
            if(paste&&dc&&(dc.providerLabel===paste.provider||dc.providerLabel===paste.sentProvider))return paste.renderMention(dc,B);
            return originalScopePill.apply(this,arguments);
          };
        }
        if(globalThis[hookNames.contextScopePill]===originalScopePill)globalThis[hookNames.contextScopePill]=wrappedScopePill;
      }else if(originalScopePill&&globalThis[hookNames.contextScopePill]===wrappedScopePill){
        globalThis[hookNames.contextScopePill]=originalScopePill;
      }
    }
    if(typeof globalThis[hookNames.resolve]==='function'){
      originalResolve ||= globalThis[hookNames.resolve];
      globalThis[hookNames.resolve]=runtimeEnabled&&hasConfigOverride?function(...args){return configureRequest(originalResolve(...args));}:originalResolve;
    }
    if(sendService&&originalSend){
      wrappedSend ||= async function(payload,...args){
        const isKeepAliveCall=Boolean(payload?.__agyKeepAlivePing||(keepAliveSendingCid&&payload?.cascadeId===keepAliveSendingCid));
        if(isKeepAliveCall){
          const cleanPayload={...payload};
          delete cleanPayload.__agyKeepAlivePing;
          const hasFrozen=Boolean(cleanPayload.cascadeId&&frozenPlannerSnapshots.has(cleanPayload.cascadeId));
          const cfg=(runtimeEnabled&&(hasFrozen||contextLimit>0||stageUpdatesEnabled))
            ?configureRequest(Wb(I.CascadeConfigSchema,cleanPayload.cascadeConfig||(typeof globalThis[hookNames.resolve]==='function'?originalResolve?.()||{}:{})),cleanPayload.cascadeId,'')
            :cleanPayload.cascadeConfig;
          return originalSend.call(this,cfg?{...cleanPayload,cascadeConfig:cfg}:cleanPayload,...args);
        }
        const edit=runtimeEnabled&&pendingEdit&&payload?.cascadeId===pendingEdit.cascadeId?pendingEdit:null;
        if(edit?.submitting)throw new Error('Agy Max: edit already submitting');
        if(edit)edit.submitting=true;
        try{
        const send=originalSend;
        let detectedGoal=null,longPaste;
        const pauseDetectedOnError=error=>{
          if(!edit||pendingEdit===edit||edit.rewinding)longPaste?.recover();
          if(detectedGoal&&payload?.cascadeId&&conversationGoals.get(payload.cascadeId)===detectedGoal){
            const paused={...detectedGoal,status:'paused',pausedElapsedMs:Math.max(0,Date.now()-(detectedGoal.startedAtMs||Date.now())),updatedAtMs:Date.now()};
            conversationGoals.delete(payload.cascadeId);
            for(const fn of goalDetectListeners){try{fn(payload.cascadeId,paused);}catch{}}
          }
          throw error;
        };
        const inlinePrepared=runtimeEnabled&&inlineImagesEnabled
          ?globalThis.__agyInlineImages?.prepareOutgoingPayload?.(payload)
          :null;
        let outgoing=inlinePrepared?.payload||payload;
        const inlinePrompt=inlinePrepared?.promptSection||'';
        try{
          longPaste=globalThis.__agyLongPaste?.prepareOutgoingPayload?.(outgoing,edit?.box);
          if(longPaste)outgoing=await longPaste.build(()=>!edit||pendingEdit===edit);
          if(edit&&pendingEdit!==edit)throw new Error('Agy Max: edit cancelled');
        }catch(error){pauseDetectedOnError(error);}
        // Detect after the paste build: before it, paste chips are still bare ids in the text.
        detectedGoal=runtimeEnabled?detectOutgoingGoal(outgoing):null;
        const outCid=outgoing?.cascadeId||'';
        if(outCid){
          const prevTmpl=lastRequestTemplates.get(outCid);
          const nextTmpl={
            ...(prevTmpl||{}),
            ...(outgoing?.metadata?{metadata:outgoing.metadata}:{}),
            ...(outgoing?.cascadeConfig?{cascadeConfig:outgoing.cascadeConfig}:{}),
            ...(outgoing?.clientType!=null?{clientType:outgoing.clientType}:{})
          };
          lastRequestTemplates.set(outCid,nextTmpl);
          if(nextTmpl.metadata||nextTmpl.cascadeConfig||nextTmpl.clientType!=null)latestRequestTemplate=nextTmpl;
        }
        if(runtimeEnabled&&prefixLockEnabled&&outCid&&!frozenPlannerSnapshots.has(outCid)){
          frozenPlannerSnapshots.set(outCid,{stageUpdates:stageUpdatesEnabled});
        }
        const rawPlain=extractItemsPlainText(outgoing?.items);
        const isSlashCompact=/^\/compact(?:\s|$)/i.test(rawPlain)||(Array.isArray(outgoing?.items)&&outgoing.items.some(it=>/^\/?compact$/i.test(slashCommandNameOf(it))));
        if(runtimeEnabled&&prefixLockEnabled&&outCid&&!isSlashCompact&&Array.isArray(outgoing?.items)){
          const tailNotes=collectTailPromptNotes(outCid,inlinePrompt);
          const tailChunk=buildTailContextChunk(tailNotes);
          const cleanedItems=stripHiddenTailItems(outgoing.items);
          if(tailChunk)outgoing={...outgoing,items:[...cleanedItems,tailChunk]};
          else if(cleanedItems.length!==outgoing.items.length)outgoing={...outgoing,items:cleanedItems};
        }
        const hasFrozenSnap=Boolean(prefixLockEnabled&&outCid&&frozenPlannerSnapshots.has(outCid));
        const activeConfigOverride=runtimeEnabled&&(hasFrozenSnap||contextLimit>0||stageUpdatesEnabled||(!prefixLockEnabled&&(hasActiveGoalOverrides()||Boolean(inlinePrompt))));
        if(edit){
          pendingEdit=null;suspendedEdits.delete(edit.cascadeId);restoreComposerHome(edit);installRequestOverrides();notifyEdit();
          const optimisticRevert=edit.optimistic?.applyOptimisticRevert?.(edit.cascadeId,edit.stepIndex-1);
          try{
            await (sendService||service()).cancelCascadeInvocation?.({cascadeId:edit.cascadeId}).catch(()=>{});
            await edit.stepHandler.revertToIndex(edit.cascadeId,edit.stepIndex-1,{conversationOnly:true});
            const nextPayload={
              ...outgoing,
              ...(outgoing.artifactComments?.length?{}:{artifactComments:edit.comments.artifactComments}),
              ...(outgoing.fileDiffComments?.length?{}:{fileDiffComments:edit.comments.fileDiffComments}),
              ...(outgoing.fileComments?.length?{}:{fileComments:edit.comments.fileComments}),
              cascadeConfig:activeConfigOverride?configureRequest(Wb(I.CascadeConfigSchema,outgoing.cascadeConfig||{}),outCid,inlinePrompt):outgoing.cascadeConfig
            };
            delete nextPayload.deliveryStrategy;
            const res=await send.call(this,nextPayload,...args);
            globalThis.__agyInlineImages?.onMessageSent?.(outCid);
            longPaste?.commit?.();
            return res;
          }catch(error){
            restoreFailedEditDraft(edit,outgoing?.items||[],outgoing?.media||[]);
            pauseDetectedOnError(error);
          }finally{optimisticRevert?.dispose?.();}
        }
        const configured=activeConfigOverride?{...outgoing,cascadeConfig:configureRequest(Wb(I.CascadeConfigSchema,outgoing.cascadeConfig||{}),outCid,inlinePrompt)}:outgoing;
        try{
          const res=await send.call(this,configured,...args);
          globalThis.__agyInlineImages?.onMessageSent?.(outCid);
          longPaste?.commit?.();
          return res;
        }catch(error){
          pauseDetectedOnError(error);
        }
        }finally{if(edit){edit.submitting=false;edit.rewinding=false;}}
      };
      sendService.sendUserCascadeMessage=(runtimeEnabled||globalThis.__agyLongPaste?.hasDrafts)?wrappedSend:originalSend;
    }
  }
  function ensureRequestHook(source){
    if(!runtimeEnabled)return false;
    try{installRequestOverrides(source);return Boolean(wrappedSend&&sendService?.sendUserCascadeMessage===wrappedSend);}catch{return false;}
  }
  function setContextLimit(limit) {
    if (![0,256000,500000,524288,1000000].includes(limit)) throw new Error('不支持的上下文上限');
    contextLimit=limit;installRequestOverrides();
  }
  function setGoalBar(enabled){goalBarEnabled=enabled===true;installRequestOverrides();}
  function setPrefixLock(enabled){prefixLockEnabled=enabled===true;if(!prefixLockEnabled)frozenPlannerSnapshots.clear();installRequestOverrides();}
  function setCacheKeepAlive(enabled){cacheKeepAliveEnabled=enabled===true;installRequestOverrides();}
  function getFrozenPlannerSnapshot(cascadeId=''){return cascadeId?(frozenPlannerSnapshots.get(cascadeId)||null):null;}
  function findChatContextForCascade(cascadeId=''){
    const stepHandlerHook=globalThis.__agyNativeBindings?.stepHandlerHook;
    const candidates=typeof document!=='undefined'?[
      ...(document.querySelectorAll?.('[data-testid="user-input-step"],[data-testid="agent-response"],[data-testid="conversation-view"],.surface-composer-card,[data-testid="agent-input-box"]')||[]),
      pageSource()
    ].filter(Boolean):[];
    let fallback=null;
    for(const el of candidates){
      const list=providers(el);
      const stepCtx=list.find(p=>typeof p.value?.stepHandler?.revertToIndex==='function')?.value;
      if(!stepCtx)continue;
      const sendCtx=typeof stepCtx.sendMessage==='function'?stepCtx:list.find(p=>typeof p.value?.sendMessage==='function')?.value;
      const ctxCid=stepCtx.cascadeContext?.state?.conversationId||sendCtx?.cascadeContext?.state?.conversationId||list.find(p=>typeof p.value?.cascadeId==='string')?.value?.cascadeId||'';
      const merged={stepHandler:stepCtx.stepHandler,sendMessage:typeof sendCtx?.sendMessage==='function'?sendCtx.sendMessage.bind(sendCtx):null};
      if(cascadeId&&ctxCid===cascadeId)return merged;
      if(!fallback&&!isNestedComposer(el))fallback=(cascadeId&&ctxCid&&ctxCid!==cascadeId)?{stepHandler:stepCtx.stepHandler,sendMessage:null}:merged;
    }
    if(fallback)return fallback;
    if(typeof stepHandlerHook==='function'){
      try{const sh=stepHandlerHook()?.stepHandler;if(typeof sh?.revertToIndex==='function')return {stepHandler:sh,sendMessage:null};}catch{}
    }
    return null;
  }
  function hasLexicalDraftContent(node){
    if(!node||typeof node!=='object')return false;
    if(typeof node.text==='string'&&node.text.trim().length>0)return true;
    if(node.type&&node.type!=='root'&&node.type!=='paragraph'&&node.type!=='text'&&node.type!=='linebreak')return true;
    if(Array.isArray(node.children))return node.children.some(hasLexicalDraftContent);
    return false;
  }
  function hasComposerDraftOrMedia(cascadeId=''){
    if(!cascadeId)return false;
    try{
      const draft=store()?.getState?.()?.inputDrafts?.drafts?.[cascadeId];
      if(draft){
        if(Array.isArray(draft.media)&&draft.media.length>0)return true;
        if(draft.editorStateJson?.root&&hasLexicalDraftContent(draft.editorStateJson.root))return true;
      }
    }catch{}
    try{
      if(typeof document?.querySelectorAll==='function'){
        for(const card of document.querySelectorAll('.surface-composer-card,[data-testid="agent-input-box"]')){
          if(isNestedComposer(card))continue;
          const cid=composerCascadeId(card);
          if(cid&&cid!==cascadeId)continue;
          if(card.querySelector?.('[data-testid="input-attachment-open"],[data-testid="input-attachment-remove"],.agy-inline-img-chip'))return true;
          if(getComposerText(card).trim().length>0)return true;
        }
      }
    }catch{}
    return false;
  }
  // Official Antigravity enums:
  // CascadeRunStatus: UNSPECIFIED=0, IDLE=1, RUNNING=2, CANCELING=3, BUSY=4
  // CortexStepStatus: PENDING=1, RUNNING=2, DONE=3, CLEARED=5, CANCELED=6, ERROR=7, GENERATING=8, WAITING=9, QUEUED=11, INTERRUPTED=12
  // ExecutorTerminationReason: UNSPECIFIED=0 (proto default; an idle client reports it too, so it proves nothing), ERROR=1, USER_CANCELED=2, MAX_INVOCATIONS=3, NO_TOOL_CALL=4,
  //   MAX_FORCED_INVOCATIONS=6, EARLY_CONTINUE=7 (continuing!), TERMINAL_STEP_TYPE=8, TERMINAL_CUSTOM_HOOK=9, INJECTED_RESPONSE=10, MAX_TOKEN_BUDGET_EXCEEDED=11, CHAINED=12 (continuing!)
  const TERMINAL_EXECUTOR_REASONS=new Set([1,2,3,4,6,8,9,10,11]);
  function isRunningCascadeStatus(status){
    return status===2||status===3||status===4||status==='RUNNING'||status==='WORKING'||status==='BUSY'||status==='CANCELING'||status==='WAITING';
  }
  let lastActivitySummaries, lastExternalActivitySummaries, hasBackgroundActivity = false;
  function languageServerBusy(){
    if(disposed)return null;
    if(keepAliveInFlightCid||hasVisibleStopButtonForCascade())return true;
    const provided=providers(pageSource());
    const registry=provided.find(p=>typeof p.value?.getAgentStates==='function')?.value;
    for(const {provider} of registry?.getAgentStates()?.values?.()||[]){
      const state=provider?.getState?.();
      if(state&&(isRunningCascadeStatus(state.status)||[7,12].includes(state.executorMetadata?.terminationReason)))return true;
    }
    const trajectory=provided.find(p=>p.value?.store?.getState)?.value.store.getState()?.trajectorySummaries;
    const summaries=trajectory?.summaries, external=trajectory?.externalSummaries;
    if(trajectory?.hasLoadedInitialSummaries!==true||!summaries||typeof summaries!=='object')return null;
    if(summaries!==lastActivitySummaries||external!==lastExternalActivitySummaries){
      const isBusy=s=>Boolean(s&&!s.killed&&(isRunningCascadeStatus(s.status)||s.notFullyIdle||s.hasRunningSubagents||s.backgroundTaskCount>0||s.waitingSteps?.length));
      hasBackgroundActivity=Object.values(summaries).some(isBusy)||Object.values(external||{}).some(isBusy);
      lastActivitySummaries=summaries;
      lastExternalActivitySummaries=external;
    }
    return hasBackgroundActivity;
  }
  function isStepStatusInFlight(status){
    return status===1||status===2||status===8||status===9||status===11
      ||status==='PENDING'||status==='RUNNING'||status==='GENERATING'||status==='WAITING'||status==='QUEUED';
  }
  function isTurnTailTrulySettled({tailCase='',tailStatus=null,toolCallCount=0,terminationReason=undefined}={}){
    if(isStepStatusInFlight(tailStatus))return false;
    if(terminationReason===7||terminationReason===12)return false;
    if(TERMINAL_EXECUTOR_REASONS.has(terminationReason))return true;
    // Canceled / errored / interrupted tail: the turn already stopped.
    if(tailStatus===6||tailStatus===7||tailStatus===12)return true;
    // Otherwise require positive proof that the last step is a completed final answer:
    // - 'userInput' -> waiting for LLM first token (NOT idle)
    // - 'plannerResponse' with toolCalls -> tool/command still executing without returning yet (NOT idle)
    // - 'generic' / tool result step -> between tool completion and next LLM step (NOT idle)
    if(!tailCase)return true;
    if(tailCase==='errorMessage'||/checkpoint|compaction/i.test(tailCase))return true;
    if(tailCase==='plannerResponse'){
      if(toolCallCount>0)return false;
      return tailStatus==null||tailStatus===0||tailStatus===3||tailStatus==='DONE';
    }
    return false;
  }
  function hasVisibleStopButtonForCascade(cascadeId=''){
    try{
      if(typeof document?.querySelectorAll!=='function')return false;
      for(const card of document.querySelectorAll('.surface-composer-card,[data-testid="agent-input-box"]')){
        if(cascadeId&&isNestedComposer(card))continue;
        const cid=composerCascadeId(card);
        if(cid&&cascadeId&&cid!==cascadeId)continue;
        if(card.querySelector?.('[data-testid*="stop" i],button[aria-label*="Stop" i],button[aria-label*="Cancel" i],button[aria-label*="停止"]'))return true;
      }
    }catch{}
    return false;
  }
  function hasPendingUserSteerForCascade(cascadeId=''){
    if(!cascadeId)return false;
    if(queueReorderBusy.has(cascadeId))return true;
    try{
      const st=resolveAgentProvider(cascadeId)?.getState?.();
      if(st?.conversationId===cascadeId&&Array.isArray(st?.pendingUserInputs)&&st.pendingUserInputs.length>0)return true;
      if(typeof document?.querySelectorAll==='function'){
        for(const card of document.querySelectorAll('.surface-composer-card,[data-testid="agent-input-box"]')){
          if(isNestedComposer(card))continue;
          const cid=composerCascadeId(card);
          if(cid&&cid!==cascadeId)continue;
          if(card.querySelector?.('[data-queued-msg-id]'))return true;
        }
      }
    }catch{}
    return false;
  }
  function isConversationIdleForKeepAlive(cascadeId=''){
    if(!cascadeId||!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(cascadeId))return false;
    if(keepAliveInFlightCid||pendingEdit?.cascadeId===cascadeId||hasPendingUserSteerForCascade(cascadeId))return false;
    if(hasComposerDraftOrMedia(cascadeId)||hasVisibleStopButtonForCascade(cascadeId))return false;
    const summary=store()?.getState?.()?.trajectorySummaries?.summaries?.[cascadeId];
    if(summary){
      if(summary.notFullyIdle||summary.hasRunningSubagents||isRunningCascadeStatus(summary.status))return false;
      if((Number(summary.backgroundTaskCount)||0)>0)return false;
      if(Array.isArray(summary.waitingSteps)&&summary.waitingSteps.length>0)return false;
    }
    const exec=executionState(cascadeId);
    if(!exec)return true;
    if(exec.notFullyIdle||exec.hasRunningSubagents||(exec.backgroundTaskCount||0)>0||(exec.waitingStepsCount||0)>0)return false;
    if(Array.isArray(exec.activeSubagents)&&exec.activeSubagents.length>0)return false;
    if(isRunningCascadeStatus(exec.status))return false;
    if(exec.live){
      if(exec.live.waiting||exec.live.inFlightStep)return false;
      if(!isTurnTailTrulySettled({
        tailCase:exec.live.lastCase,
        tailStatus:exec.live.lastStatus,
        toolCallCount:exec.live.toolCallCount||0,
        terminationReason:exec.terminationReason
      }))return false;
    }else if(exec.terminationReason===7||exec.terminationReason===12){
      return false;
    }
    return true;
  }
  async function resolvePrePingState(cascadeId,svc){
    let lastStepIndex=-1,isCompactedTail=false,tailInFlight=false,genCount=0;
    const execNow=executionState(cascadeId);
    if(typeof svc?.getCascadeTrajectory==='function'){
      try{
        const data=await svc.getCascadeTrajectory({cascadeId});
        const steps=Array.isArray(data?.trajectory?.steps)?data.trajectory.steps:[];
        const gens=Array.isArray(data?.trajectory?.generatorMetadata)?data.trajectory.generatorMetadata:[];
        genCount=gens.length;
        if(steps.length){
          const indices=steps.map((s,idx)=>typeof HU==='function'?Number(HU(s?.metadata)):(Number.isInteger(s?.metadata?.index)?s.metadata.index:idx)).filter(Number.isInteger);
          if(indices.length)lastStepIndex=Math.max(...indices);
          const tail=steps.at(-1);
          const tailCase=String(tail?.step?.case||'');
          if(/checkpoint|compaction/i.test(tailCase))isCompactedTail=true;
          const tailVal=tail?.step?.value||{};
          const tailToolCalls=Array.isArray(tailVal.toolCalls)?tailVal.toolCalls.length:0;
          if(steps.some(s=>isStepStatusInFlight(s?.status))||!isTurnTailTrulySettled({
            tailCase,
            tailStatus:tail?.status,
            toolCallCount:tailToolCalls,
            terminationReason:execNow?.terminationReason
          })){
            tailInFlight=true;
          }
        }
      }catch{}
    }
    if(lastStepIndex<0){
      if(Number.isInteger(execNow?.lastStepIndex))lastStepIndex=execNow.lastStepIndex;
    }
    return {lastStepIndex,isCompactedTail,tailInFlight,genCount};
  }
  async function sendKeepAlivePing(cascadeId,{pollMs=200,timeoutMs=25000}={}){
    if(!isConversationIdleForKeepAlive(cascadeId))return {ok:false,reason:'busy'};
    let svc=sendService;
    try{svc ||= service();}catch{}
    const chatCtx=findChatContextForCascade(cascadeId);
    const stepHandler=chatCtx?.stepHandler;
    if(typeof stepHandler?.revertToIndex!=='function')return {ok:false,reason:'no_revert_handler'};
    if(typeof chatCtx?.sendMessage!=='function'&&typeof svc?.sendUserCascadeMessage!=='function')return {ok:false,reason:'no_send'};
    const pre=await resolvePrePingState(cascadeId,svc);
    if(!Number.isInteger(pre.lastStepIndex)||pre.lastStepIndex<0)return {ok:false,reason:'no_steps'};
    if(pre.isCompactedTail)return {ok:false,reason:'already_compacted'};
    if(pre.tailInFlight||!isConversationIdleForKeepAlive(cascadeId))return {ok:false,reason:'busy'};
    keepAliveInFlightCid=cascadeId;
    installRequestOverrides();
    const item=(typeof I==='object'&&I?.TextOrScopeItemSchema&&typeof Wb==='function')
      ?Wb(I.TextOrScopeItemSchema,{chunk:{case:'text',value:'Reply OK only. Do not call any tools.'}})
      :{chunk:{case:'text',value:'Reply OK only. Do not call any tools.'}};
    let inputTokens=null,cacheReadTokens=null,pingError='',pingDispatched=false;
    try{
      keepAliveSendingCid=cascadeId;
      try{
        const tmpl=lastRequestTemplates.get(cascadeId);
        if(typeof svc?.sendUserCascadeMessage==='function'&&(tmpl?.metadata||typeof chatCtx?.sendMessage!=='function')){
          pingDispatched=true;
          await svc.sendUserCascadeMessage({...(tmpl||{}),cascadeId,items:[item],__agyKeepAlivePing:true});
        }else{
          pingDispatched=true;
          await chatCtx.sendMessage({type:1,cascadeId,items:[item],media:[],resend:'edit',commentOverrides:{artifactComments:[],fileDiffComments:[],fileComments:[]}});
        }
      }finally{keepAliveSendingCid='';}
      const deadline=Date.now()+Math.max(500,Number(timeoutMs)||25000);
      let advanced=false;
      while(Date.now()<deadline){
        if(typeof setTimeout==='function')await new Promise(r=>setTimeout(r,Math.max(10,Number(pollMs)||200)));
        else await Promise.resolve();
        const cur=await resolvePrePingState(cascadeId,svc);
        const exec=executionState(cascadeId);
        if(cur.lastStepIndex>pre.lastStepIndex||cur.genCount>pre.genCount)advanced=true;
        const settled=!cur.tailInFlight&&(!exec||(!exec.notFullyIdle&&!exec.hasRunningSubagents&&(exec.backgroundTaskCount||0)===0&&!exec.live?.inFlightStep&&!isRunningCascadeStatus(exec.status)));
        if(advanced&&settled)break;
      }
      if(!advanced){
        await svc?.cancelCascadeInvocation?.({cascadeId}).catch(()=>{});
      }
      if(typeof svc?.getCascadeTrajectory==='function'){
        try{
          const after=await svc.getCascadeTrajectory({cascadeId});
          const gens=Array.isArray(after?.trajectory?.generatorMetadata)?after.trajectory.generatorMetadata:[];
          const lastGen=gens.at(-1);
          if(lastGen){
            const usage=lastGen.metadata?.value?.usage||{};
            inputTokens=Number(usage.inputTokens??usage.promptTokens??lastGen.inputTokens)||0;
            cacheReadTokens=Number(usage.cacheReadTokens??usage.cachedContentTokenCount??lastGen.cacheReadTokens)||0;
            if(lastGen.error)pingError=String(lastGen.error);
          }
        }catch{}
      }
    }catch(err){
      pingError=String(err?.message||err||'ping_failed');
    }finally{
      if(pingDispatched){
        try{await stepHandler.revertToIndex(cascadeId,pre.lastStepIndex,{conversationOnly:true});}catch{}
      }
      keepAliveInFlightCid='';
    }
    if(pingError)return {ok:false,reason:'error',error:pingError,revertedTo:pre.lastStepIndex,timestampMs:Date.now()};
    return {ok:true,revertedTo:pre.lastStepIndex,timestampMs:Date.now(),inputTokens,cacheReadTokens,error:''};
  }
  async function sendBackgroundCompact(cascadeId){
    if(!isConversationIdleForKeepAlive(cascadeId))return {ok:false,reason:'busy'};
    let svc=sendService;
    try{svc ||= service();}catch{}
    const chatCtx=findChatContextForCascade(cascadeId);
    const pre=await resolvePrePingState(cascadeId,svc);
    if(pre.tailInFlight||!isConversationIdleForKeepAlive(cascadeId))return {ok:false,reason:'busy'};
    if(pre.isCompactedTail)return {ok:false,reason:'already_compacted'};
    if(typeof svc?.compactConversation==='function'){
      try{await svc.compactConversation({cascadeId});return {ok:true,method:'rpc'};}
      catch{if(!isConversationIdleForKeepAlive(cascadeId))return {ok:false,reason:'busy'};}
    }
    if(typeof chatCtx?.sendMessage!=='function'&&typeof svc?.sendUserCascadeMessage!=='function')return {ok:false,reason:'no_send'};
    installRequestOverrides();
    const schemas=globalThis.__agyNativeBindings?.commonSchemas||(typeof I==='object'?I:null);
    const itemSchema=(typeof I==='object'&&I?.TextOrScopeItemSchema)||schemas?.TextOrScopeItemSchema||null;
    const csiSchema=schemas?.ContextScopeItemSchema||(typeof I==='object'&&I?.ContextScopeItemSchema)||null;
    const slashScopeSchema=schemas?.SlashCommandScopeItemSchema
      ||(typeof I==='object'&&I?.SlashCommandScopeItemSchema)
      ||resolveNestedMessageSchema(csiSchema,['slashCommand','slash_command']);
    const slashInfoSchema=schemas?.SlashCommandInfoSchema
      ||(typeof I==='object'&&I?.SlashCommandInfoSchema)
      ||resolveNestedMessageSchema(slashScopeSchema,['info']);
    // Never fall back to plain text "/compact": that sends a normal prompt to the LLM instead of running compaction.
    if(!itemSchema||!csiSchema||!slashScopeSchema||typeof Wb!=='function')return {ok:false,reason:'no_compact_schema'};
    let compactInfo=null;
    if(typeof svc?.getSlashCommands==='function'){
      try{
        const res=await svc.getSlashCommands({cascadeId});
        const cmds=Array.isArray(res)?res:(Array.isArray(res?.commands)?res.commands:[]);
        const match=cmds.find(c=>String(c?.info?.name||'').trim().toLowerCase()==='compact');
        if(match?.info)compactInfo=match.info;
      }catch{}
      if(!isConversationIdleForKeepAlive(cascadeId))return {ok:false,reason:'busy'};
    }
    const infoInit={name:'compact',type:1,icon:'collapse_all'};
    const infoVal=compactInfo||(slashInfoSchema?Wb(slashInfoSchema,infoInit):infoInit);
    const slashScope=Wb(slashScopeSchema,{info:infoVal});
    const csi=Wb(csiSchema,{scopeItem:{case:'slashCommand',value:slashScope}});
    const item=Wb(itemSchema,{chunk:{case:'item',value:csi}});
    try{
      keepAliveSendingCid=cascadeId;
      try{
        if(typeof chatCtx?.sendMessage==='function'){
          await chatCtx.sendMessage({type:1,cascadeId,items:[item],media:[],commentOverrides:{artifactComments:[],fileDiffComments:[],fileComments:[]}});
        }else{
          const tmpl=lastRequestTemplates.get(cascadeId)||{};
          await svc.sendUserCascadeMessage({...tmpl,cascadeId,items:[item]});
        }
      }finally{keepAliveSendingCid='';}
      return {ok:true,method:'slashCommand'};
    }catch(err){
      return {ok:false,reason:'error',error:String(err?.message||err||'compact_failed')};
    }
  }
  function canKeepAliveBackground(cascadeId=''){
    if(!cascadeId)return false;
    const ctx=findChatContextForCascade(cascadeId);
    if(typeof ctx?.sendMessage==='function'&&typeof ctx?.stepHandler?.revertToIndex==='function')return true;
    let svc=sendService;
    try{svc ||= service();}catch{}
    return typeof ctx?.stepHandler?.revertToIndex==='function'&&typeof svc?.sendUserCascadeMessage==='function';
  }
  function setInlineImages(enabled){inlineImagesEnabled=enabled===true;globalThis.__agyInlineImages?.setEnabled?.(runtimeEnabled&&inlineImagesEnabled);installRequestOverrides();}
  function setInlineImagesLanguage(lang){globalThis.__agyInlineImages?.setLanguage?.(lang);}
  function setConversationGoal(cascadeId,goal){
    if(!cascadeId)return;
    if(!goal||(goal.status!=='active'&&!(goal.status==='cleared'&&goal.clearedNative)&&!(goal.status==='paused'&&goal.pausedNative))){
      conversationGoals.delete(cascadeId);
    }else{
      conversationGoals.set(cascadeId,goal);
    }
    try{installRequestOverrides();}catch{}
  }
  function refreshSidebarList(){
    try{
      const nav=document.querySelector('[role="navigation"][aria-label="Sidebar"],[role="navigation"][data-agy-original-aria-label="Sidebar"]')
        ||document.querySelector('[role="navigation"][aria-label="侧边栏"],[role="navigation"][aria-label="側邊欄"]');
      if(!nav)return;
      const root=fiber(nav);
      if(!root)return;
      const seen=new Set(),stack=[root];
      while(stack.length){
        const node=stack.pop();
        if(!node||seen.has(node))continue;
        seen.add(node);
        for(let h=node.memoizedState;h&&typeof h==='object';h=h.next){
          if(h.memoizedState&&typeof h.memoizedState==='object'&&'onlyShowFirstFewConvos' in h.memoizedState&&typeof h.queue?.dispatch==='function'){
            h.queue.dispatch(prev=>prev?{...prev}:{onlyShowFirstFewConvos:{}});
            return;
          }
        }
        if(node.child)stack.push(node.child);
        if(node.sibling)stack.push(node.sibling);
      }
    }catch{/* Best effort refresh. */}
  }
  let pinStorage=null,stopPinStorageWatch=null;
  // Reads the client's usePersistentState backing store synchronously; storage changes re-render the sidebar instead of a hook subscription.
  function persistedSidebarValue(key){
    if(!pinStorage){
      pinStorage=providers(pageSource()).map(p=>p.value?.core?.storageService).find(s=>typeof s?.get==='function')||null;
      if(pinStorage&&typeof pinStorage.onDidChange==='function')stopPinStorageWatch=pinStorage.onDidChange(changes=>{if(changes&&('pinnedProjectIds' in changes||'pinned_workspace_row_order' in changes))refreshSidebarList();});
    }
    try{const raw=pinStorage?.get(key);return typeof raw==='string'?JSON.parse(raw):raw;}catch{return undefined;}
  }
  function reorderPinnedSectionItems(items){
    if(!Array.isArray(items)||!items.length)return items;
    const startIdx=items.findIndex(it=>it?.type==='section-header'&&it.id==='section-pinned');
    if(startIdx<0)return items;
    let endIdx=items.length;
    for(let i=startIdx+1;i<items.length;i++){
      const cur=items[i];
      if((cur?.type==='spacer'&&cur.id==='spacer-section-pinned')||cur?.type==='section-header'){endIdx=i;break;}
    }
    if(endIdx<=startIdx+2)return items;
    const looseRows=[],folderBlocks=[];
    for(let i=startIdx+1;i<endIdx;i++){
      const cur=items[i];
      if(cur?.type==='row'&&cur.groupId==='pinned'&&!cur.folderId&&!cur.isIndented)looseRows.push(cur);
      else folderBlocks.push(cur);
    }
    if(!looseRows.length||!folderBlocks.length)return items;
    return [...items.slice(0,startIdx+1),...looseRows,...folderBlocks,...items.slice(endIdx)];
  }
  let btwSubtreeEnabled=false,btwFoldedSet=new Set(),btwDetachedSet=new Set(),btwArchivedSet=new Set(),btwDeletedSet=new Set(),btwDiskMeta={},btwPersistenceHooks=null;
  let syncingProjectMoves=false,hydratingBtw=false;
  const activeProjectMoveRequests=new Map();
  const syncedBtwSummarySig=new Map();
  const isExcludedBtw=cid=>!cid||btwDetachedSet.has(cid)||btwDeletedSet.has(cid);
  function normalizeProjectTarget(raw){
    const val=typeof raw==='string'?raw.trim():'';
    return !val||val==='standalone'||val==='outside-of-project'?'outside-of-project':val;
  }
  function makeProtoTimestamp(sec,sampleTs=null){
    const nSec=Math.floor(Number(sec)||0);
    if(nSec<=0)return undefined;
    if(sampleTs&&typeof sampleTs==='object'){
      const proto=Object.getPrototypeOf(sampleTs);
      const next=proto?Object.create(proto):{};
      return Object.assign(next,sampleTs,{seconds:typeof sampleTs.seconds==='bigint'?BigInt(nSec):nSec,nanos:0});
    }
    return {seconds:typeof BigInt==='function'?BigInt(nSec):nSec,nanos:0};
  }
  // Pure read-only snapshot safe to call inside wrappedSidebarItems during React render
  function btwTreeSnapshot(){
    const s=store()?.getState?.();
    const summaries=s?.trajectorySummaries?.summaries;
    if(!summaries||typeof summaries!=='object')return {parentByChild:{},childrenByParent:{},titlesByChild:{}};
    const extSummaries=s?.trajectorySummaries?.externalSummaries||{};
    const ephemeral=s?.ephemeralFork?.forks||{};
    const sideViews={...(s?.sidePanelV2?.viewsByTreeKey||{}),...(s?.sidePanelV2?.conversationPanes||{})};
    const directParent={};
    const rawOrder=new Map();
    const pushOrder=(pid,cid)=>{
      if(!rawOrder.has(pid))rawOrder.set(pid,[]);
      const arr=rawOrder.get(pid);
      if(!arr.includes(cid))arr.push(cid);
    };
    for(const [pid,sum] of Object.entries(summaries)){
      const ids=sum?.annotations?.sideQuestionCascadeIds;
      if(!Array.isArray(ids)||!ids.length)continue;
      for(const cid of ids){
        if(isExcludedBtw(cid)||cid===pid)continue;
        directParent[cid]=pid;
        pushOrder(pid,cid);
      }
    }
    for(const [cid,meta] of Object.entries(btwDiskMeta)){
      const pid=meta?.parentId;
      if(isExcludedBtw(cid)||!pid||cid===pid||directParent[cid])continue;
      directParent[cid]=pid;
      pushOrder(pid,cid);
    }
    for(const [cid,fork] of Object.entries(ephemeral)){
      const pid=fork?.parentConversationId;
      if(isExcludedBtw(cid)||!pid||cid===pid||directParent[cid])continue;
      directParent[cid]=pid;
      pushOrder(pid,cid);
    }
    for(const view of Object.values(sideViews)){
      const allTabs=[...(view?.tabs||[]),...((view?.closedTabs||[]).map(t=>t?.tab))];
      for(const tab of allTabs){
        if(tab?.content?.type!=='sideQuestionView')continue;
        const {cascadeId:cid,parentCascadeId:pid}=tab.content.sideQuestionView||{};
        if(isExcludedBtw(cid)||!pid||cid===pid||directParent[cid])continue;
        directParent[cid]=pid;
        pushOrder(pid,cid);
      }
    }
    const parentByChild={},childrenByParent={},titlesByChild={};
    const resolveTop=cid=>{
      let cur=directParent[cid]||'',hops=0;
      const seen=new Set([cid]);
      while(cur&&directParent[cur]&&!seen.has(directParent[cur])&&hops++<6){
        seen.add(cur);
        cur=directParent[cur];
      }
      return cur;
    };
    for(const cid of Object.keys(directParent)){
      const immediate=directParent[cid];
      const top=resolveTop(cid);
      if(!top||!summaries[top])continue;
      const listedOnParent=Array.isArray(summaries[immediate]?.annotations?.sideQuestionCascadeIds)
        &&summaries[immediate].annotations.sideQuestionCascadeIds.includes(cid);
      if(!summaries[cid]&&!extSummaries[cid]&&!ephemeral[cid]&&!btwDiskMeta[cid]&&!listedOnParent)continue;
      parentByChild[cid]=top;
      if(!childrenByParent[top])childrenByParent[top]=[];
      if(!childrenByParent[top].includes(cid))childrenByParent[top].push(cid);
      const rawTitle=String(
        summaries[cid]?.annotations?.title
        ||summaries[top]?.annotations?.sideQuestionTitles?.[cid]
        ||summaries[immediate]?.annotations?.sideQuestionTitles?.[cid]
        ||btwDiskMeta[cid]?.title
        ||ephemeral[cid]?.question
        ||''
      ).replace(/\s+/g,' ').trim();
      if(rawTitle)titlesByChild[cid]=rawTitle;
    }
    for(const [top,list] of Object.entries(childrenByParent)){
      const explicit=rawOrder.get(top)||[];
      list.sort((a,b)=>{
        const ia=explicit.indexOf(a),ib=explicit.indexOf(b);
        if(ia>=0&&ib>=0)return ia-ib;
        if(ia>=0)return -1;
        if(ib>=0)return 1;
        const ta=Number(summaries[a]?.createdTime?.seconds||btwDiskMeta[a]?.createdAtSec||0);
        const tb=Number(summaries[b]?.createdTime?.seconds||btwDiskMeta[b]?.createdAtSec||0);
        return (ta-tb)||a.localeCompare(b);
      });
    }
    return {parentByChild,childrenByParent,titlesByChild};
  }
  // Hydrates SIDE_QUESTION entries into Redux summaries via applyStreamBatch so SidebarRow renders
  // the backend AI-generated overview title + accurate relative timestamp (41m, 6h) with IDLE status.
  function hydrateBtwSummaries(metaOverride=null){
    if(metaOverride&&typeof metaOverride==='object'){
      const filtered={};
      for(const [k,v] of Object.entries(metaOverride)){
        if(!btwDeletedSet.has(k)&&!btwDetachedSet.has(k))filtered[k]=v;
      }
      btwDiskMeta={...btwDiskMeta,...filtered};
    }
    if(hydratingBtw)return 0;
    const st=store();
    if(!st?.dispatch)return 0;
    const s=st.getState?.();
    const summaries=s?.trajectorySummaries?.summaries;
    if(!summaries||typeof summaries!=='object')return 0;
    const extSummaries=s?.trajectorySummaries?.externalSummaries||{};
    const snap=btwTreeSnapshot();
    const sampleTs=Object.values(summaries).find(v=>v?.lastModifiedTime)?.lastModifiedTime||null;
    const updates=[];
    for(const [cid,parentId] of Object.entries(snap.parentByChild)){
      const parentSum=summaries[parentId];
      const existing=summaries[cid]||extSummaries[cid]||null;
      const disk=btwDiskMeta[cid]||{};
      const title=String(
        existing?.annotations?.title
        ||snap.titlesByChild[cid]
        ||disk.title
        ||''
      ).replace(/\s+/g,' ').trim();
      const updatedSec=Number(existing?.lastModifiedTime?.seconds||disk.updatedAtSec||parentSum?.lastModifiedTime?.seconds||0);
      const createdSec=Number(existing?.createdTime?.seconds||disk.createdAtSec||updatedSec||0);
      const exec=executionState(cid);
      const ext=extSummaries[cid]||null;
      // summaries[cid] is written by hydrateBtwSummaries itself; reading its status back latches running=true forever.
      const running=exec?[2,4].includes(exec.status):Boolean(!ext?.killed&&[2,4].includes(ext?.status));
      const status=running?2:1;
      const isArchived=btwArchivedSet.has(cid);
      const stepCount=Number(existing?.stepCount||disk.stepCount||1);
      const sig=`${title}|${updatedSec}|${status}|${isArchived}|${Boolean(summaries[cid])}`;
      if(syncedBtwSummarySig.get(cid)===sig&&summaries[cid]&&Boolean(summaries[cid]?.annotations?.archived)===isArchived)continue;
      const tsUpdated=existing?.lastModifiedTime||(updatedSec>0?makeProtoTimestamp(updatedSec,sampleTs):undefined);
      const tsCreated=existing?.createdTime||(createdSec>0?makeProtoTimestamp(createdSec,sampleTs):undefined);
      const annPayload={
        ...(existing?.annotations||{}),
        archived:isArchived,
        ...(title?{title}:{}),
        ...(tsUpdated&&!existing?.annotations?.lastUserViewTime?{lastUserViewTime:tsUpdated}:{})
      };
      const createProto=(typeof If==='object'&&If&&typeof ic==='function')
        ?[If,ic]
        :(typeof YF==='object'&&YF&&typeof Wb==='function'?[YF,Wb]:null);
      const annObj=createProto&&createProto[0].ConversationAnnotationsSchema
        ?createProto[1](createProto[0].ConversationAnnotationsSchema,annPayload)
        :annPayload;
      const baseFields={
        summary:title||(existing?.summary||''),
        stepCount,
        status,
        notFullyIdle:false,
        trajectoryType:22,
        source:0,
        workspaces:existing?.workspaces||parentSum?.workspaces||[],
        waitingSteps:existing?.waitingSteps||[],
        annotations:annObj,
        ...(tsUpdated?{lastModifiedTime:tsUpdated,lastUserInputTime:existing?.lastUserInputTime||tsUpdated}:{}),
        ...(tsCreated?{createdTime:tsCreated}:{}),
        ...(parentSum?.trajectoryMetadata?{trajectoryMetadata:parentSum.trajectoryMetadata}:{})
      };
      const summaryProto=createProto&&createProto[0].CascadeTrajectorySummarySchema
        ?createProto[1](createProto[0].CascadeTrajectorySummarySchema,baseFields)
        :baseFields;
      updates.push([cid,summaryProto,sig]);
    }
    if(updates.length){
      hydratingBtw=true;
      for(const [id,,sig] of updates)syncedBtwSummarySig.set(id,sig);
      try{
        st.dispatch({
          type:'trajectorySummaries/applyStreamBatch',
          payload:{updates:updates.map(([id,proto])=>[id,proto]),deletes:[]}
        });
      }catch{
        for(const [id] of updates)syncedBtwSummarySig.delete(id);
      }finally{
        hydratingBtw=false;
      }
    }
    return updates.length;
  }
  function injectBtwChildRows(items,args){
    if(!Array.isArray(items))return items;
    const snap=btwTreeSnapshot();
    const parentsWithChildren=Object.keys(snap.childrenByParent);
    if(!parentsWithChildren.length)return items;
    const summaries=store()?.getState?.()?.trajectorySummaries?.summaries||{};
    const archivedOnly=Boolean(args?.archivedOnly);
    if(!items.length&&!archivedOnly)return items;
    const activeId=activeRouteCascadeId();
    const activeParentId=activeId&&!btwArchivedSet.has(activeId)?snap.parentByChild[activeId]||'':'';
    let working=items;
    // Keep the parent of an active /btw child visible even when collapsed under "See all"
    if(!archivedOnly&&activeParentId&&!working.some(it=>it?.type==='row'&&it.cascadeId===activeParentId)&&Array.isArray(args?.groups)){
      const ownerGroup=args.groups.find(g=>Array.isArray(g?.items)&&g.items.some(x=>x?.cascadeId===activeParentId));
      if(ownerGroup?.id){
        const showMoreIdx=working.findIndex(it=>it?.type==='show-more'&&it.groupId===ownerGroup.id);
        if(showMoreIdx>=0){
          working=[
            ...working.slice(0,showMoreIdx),
            {type:'row',id:activeParentId,cascadeId:activeParentId,isIndented:ownerGroup.id!=='standalone',groupId:ownerGroup.id},
            ...working.slice(showMoreIdx)
          ];
        }
      }
    }
    const out=[];
    const injected=new Set();
    for(const item of working){
      out.push(item);
      if(item?.type!=='row'||!item.cascadeId||snap.parentByChild[item.cascadeId])continue;
      const children=snap.childrenByParent[item.cascadeId];
      if(!children?.length)continue;
      const folded=!archivedOnly&&btwFoldedSet.has(item.cascadeId);
      if(folded)continue;
      for(const sqId of children){
        const sqSum=summaries[sqId];
        const isArch=btwArchivedSet.has(sqId)||Boolean(sqSum?.annotations?.archived);
        if(isArch!==archivedOnly)continue;
        const rowKey=item.groupId==='pinned'?`${sqId}__pinned`:sqId;
        injected.add(sqId);
        out.push({
          type:'row',
          id:rowKey,
          cascadeId:sqId,
          isIndented:Boolean(item.isIndented),
          groupId:item.groupId,
          ...(item.folderId?{folderId:item.folderId}:{}),
          agyAside:true,
          agyParentId:item.cascadeId
        });
      }
    }
    if(archivedOnly){
      for(const [sqId,parentId] of Object.entries(snap.parentByChild)){
        if(injected.has(sqId))continue;
        const sqSum=summaries[sqId];
        const isArch=btwArchivedSet.has(sqId)||Boolean(sqSum?.annotations?.archived);
        if(!isArch)continue;
        out.push({
          type:'row',
          id:sqId,
          cascadeId:sqId,
          isIndented:false,
          groupId:'standalone',
          agyAside:true,
          agyParentId:parentId
        });
      }
    }
    return out;
  }
  function setBtwSubtree(enabled){
    const next=enabled===true;
    const changed=btwSubtreeEnabled!==next;
    btwSubtreeEnabled=next;
    syncSidebarHooks();
    if(changed)refreshSidebarList();
  }
  function setBtwPersistenceHooks(hooks=null){
    btwPersistenceHooks=hooks&&typeof hooks==='object'?hooks:null;
  }
  function setBtwTreeState({foldedIds,detachedIds,archivedIds,deletedIds,btwMeta}={}){
    let changed=false;
    if(Array.isArray(foldedIds)){
      const nextFolded=new Set(foldedIds.filter(validCascadeId));
      if(nextFolded.size!==btwFoldedSet.size||[...nextFolded].some(id=>!btwFoldedSet.has(id))){
        btwFoldedSet=nextFolded;
        changed=true;
      }
    }
    if(Array.isArray(detachedIds)){
      const nextDetached=new Set(detachedIds.filter(validCascadeId));
      if(nextDetached.size!==btwDetachedSet.size||[...nextDetached].some(id=>!btwDetachedSet.has(id))){
        btwDetachedSet=nextDetached;
        changed=true;
      }
    }
    if(Array.isArray(deletedIds)){
      const nextDeleted=new Set(deletedIds.filter(validCascadeId));
      if(nextDeleted.size!==btwDeletedSet.size||[...nextDeleted].some(id=>!btwDeletedSet.has(id))){
        btwDeletedSet=nextDeleted;
        for(const id of btwDeletedSet){
          delete btwDiskMeta[id];
          syncedBtwSummarySig.delete(id);
        }
        changed=true;
      }
    }
    if(Array.isArray(archivedIds)){
      const nextArchived=new Set(archivedIds.filter(id=>validCascadeId(id)&&!btwDeletedSet.has(id)));
      if(nextArchived.size!==btwArchivedSet.size||[...nextArchived].some(id=>!btwArchivedSet.has(id))){
        for(const id of new Set([...btwArchivedSet,...nextArchived]))syncedBtwSummarySig.delete(id);
        btwArchivedSet=nextArchived;
        changed=true;
      }
    }
    if(btwMeta&&typeof btwMeta==='object'){
      const filtered={};
      for(const [k,v] of Object.entries(btwMeta)){
        if(!btwDeletedSet.has(k)&&!btwDetachedSet.has(k))filtered[k]=v;
      }
      btwDiskMeta={...btwDiskMeta,...filtered};
      changed=true;
    }
    if(changed&&btwSubtreeEnabled){
      hydrateBtwSummaries();
      refreshSidebarList();
    }
  }
  async function archiveBtwConversation(sqId,archived=true){
    if(!validCascadeId(sqId))throw new Error('无效的侧边对话 ID');
    const nextArch=Boolean(archived);
    const snap=btwTreeSnapshot();
    const ownerId=snap.parentByChild[sqId]||'';
    if(nextArch)btwArchivedSet.add(sqId);
    else btwArchivedSet.delete(sqId);
    syncedBtwSummarySig.delete(sqId);
    hydrateBtwSummaries();
    if(nextArch&&activeRouteCascadeId()===sqId){
      const r=router();
      if(ownerId)activateConversationPane(ownerId);
      else if(typeof r?.navigate==='function')await r.navigate({to:'/'}).catch(()=>{});
    }
    refreshSidebarList();
    return {ok:true,conversationId:sqId,archived:nextArch,parentId:ownerId};
  }
  async function deleteBtwConversation(sqId,parentId=''){
    if(!validCascadeId(sqId))throw new Error('无效的侧边对话 ID');
    const st=store();
    const summaries=st?.getState?.()?.trajectorySummaries?.summaries||{};
    const snap=btwTreeSnapshot();
    const ownerId=parentId||snap.parentByChild[sqId]||btwDiskMeta[sqId]?.parentId||'';
    btwDeletedSet.add(sqId);
    btwArchivedSet.delete(sqId);
    delete btwDiskMeta[sqId];
    syncedBtwSummarySig.delete(sqId);
    st?.dispatch?.({type:'trajectorySummaries/applyOptimisticDelete',payload:{cascadeId:sqId}});
    if(ownerId&&st?.dispatch){
      const rmReq=`agy-del-sq-${Date.now().toString(36)}`;
      st.dispatch({type:'trajectorySummaries/applyOptimisticAnnotationBatch',payload:{cascadeIds:[ownerId],annotations:{removeSideQuestionCascadeId:sqId},requestId:rmReq}});
      st.dispatch({type:'trajectorySummaries/settleOptimisticAnnotationBatch',payload:{cascadeIds:[ownerId],requestId:rmReq}});
      try{
        const svc=service();
        const curIds=summaries[ownerId]?.annotations?.sideQuestionCascadeIds;
        if(Array.isArray(curIds)&&typeof svc?.updateConversationAnnotations==='function'){
          const remaining=curIds.filter(x=>x!==sqId);
          const ann=typeof YF==='object'&&YF?.ConversationAnnotationsSchema&&typeof Wb==='function'
            ?Wb(YF.ConversationAnnotationsSchema,{sideQuestionCascadeIds:remaining})
            :{sideQuestionCascadeIds:remaining};
          await svc.updateConversationAnnotations([ownerId],ann,true).catch(()=>{});
        }
      }catch{}
    }
    try{
      const svc=service();
      if(typeof svc?.deleteCascadeTrajectory==='function'){
        await svc.deleteCascadeTrajectory(sqId).catch(()=>{});
      }else if(typeof svc?.deleteSummary==='function'){
        await svc.deleteSummary({cascadeId:sqId}).catch(()=>{});
      }
    }catch{}
    if(activeRouteCascadeId()===sqId){
      const r=router();
      if(ownerId)activateConversationPane(ownerId);
      else if(typeof r?.navigate==='function')await r.navigate({to:'/'}).catch(()=>{});
    }
    refreshSidebarList();
    return {ok:true,conversationId:sqId,parentId:ownerId};
  }
  function syncSidebarHooks(){
    const itemsName=hookNames.sidebarItems;
    if(itemsName&&typeof globalThis[itemsName]==='function'){
      originalSidebarItems ||= globalThis[itemsName];
      wrappedSidebarItems ||= function(args){
        if(runtimeEnabled&&args&&!args.archivedOnly&&args.groupBy!=='none'){
          sidebarProjectCounts.clear();
          const snap=btwSubtreeEnabled?btwTreeSnapshot():null;
          const summaries=snap?store()?.getState?.()?.trajectorySummaries?.summaries||{}:{};
          const countGroupItems=list=>{
            if(!Array.isArray(list))return 0;
            let n=0;
            for(const it of list){
              n+=1;
              const kids=it?.cascadeId&&snap?.childrenByParent?.[it.cascadeId];
              if(Array.isArray(kids)){
                for(const sqId of kids){
                  if(!btwArchivedSet.has(sqId)&&!summaries[sqId]?.annotations?.archived)n+=1;
                }
              }
            }
            return n;
          };
          for(const g of [...(args.groups||[]),...(args.pinnedWorkspaces||[])]){
            if(g?.id&&g.id!=='standalone')sidebarProjectCounts.set(g.id,countGroupItems(g.items));
          }
          sidebarLoosePinnedCount=Array.isArray(args.sortedPinnedIds)?args.sortedPinnedIds.length:0;
        }
        const effectiveLimit=sidebarForceExpandAll&&!args?.archivedOnly?-1:sidebarProjectLimit;
        let res;
        if(!runtimeEnabled||effectiveLimit===0||!args||args.groupBy==='none'||!Array.isArray(args.groups)){
          res=originalSidebarItems(args);
        }else{
          const origFlags=args.onlyShowFirstFewConvos||{};
          const allExpanded={...origFlags};
          for(const g of [...args.groups,...(args.pinnedWorkspaces||[])])if(g?.id&&g.id!=='standalone')allExpanded[g.id]=false;
          const full=originalSidebarItems({...args,onlyShowFirstFewConvos:allExpanded});
          const totals=new Map();
          for(const g of args.groups)if(g?.id&&g.id!=='standalone')totals.set(g.id,Array.isArray(g.items)?g.items.length:0);
          if(!Array.isArray(full))res=full;
          else if(effectiveLimit===-1){
            const pinnedById=new Map((args.pinnedWorkspaces||[]).filter(w=>w?.id).map(w=>[w.id,w]));
            const expandedOut=[],seenPinnedRows=new Set();
            for(const item of full){
              if(item?.type==='row'&&item.cascadeId&&item.folderId)seenPinnedRows.add(`${item.folderId}:${item.cascadeId}`);
            }
            for(const item of full){
              if(item?.type==='show-more'&&totals.has(item.groupId))continue;
              if(sidebarForceExpandAll&&item?.type==='show-more'&&pinnedById.has(item.groupId)){
                const pw=pinnedById.get(item.groupId);
                for(const it of pw.items||[]){
                  if(!it?.cascadeId||seenPinnedRows.has(`${pw.id}:${it.cascadeId}`))continue;
                  seenPinnedRows.add(`${pw.id}:${it.cascadeId}`);
                  expandedOut.push({type:'row',id:it.cascadeId,cascadeId:it.cascadeId,isIndented:true,groupId:pw.id,folderId:pw.id});
                }
                continue;
              }
              expandedOut.push(item);
            }
            res=expandedOut;
          }else{
            const out=[],seen=new Map();
            for(let i=0;i<full.length;i++){
              const item=full[i];
              if(item?.type==='show-more'&&totals.has(item.groupId))continue;
              if(item?.type==='row'&&item.isIndented&&totals.has(item.groupId)){
                const gid=item.groupId,total=totals.get(gid),collapsed=origFlags[gid]??true;
                const idx=seen.get(gid)||0;seen.set(gid,idx+1);
                if(!collapsed||idx<effectiveLimit)out.push(item);
                const nextItem=full[i+1];
                const isLastOfGroup=!nextItem||nextItem.type!=='row'||!nextItem.isIndented||nextItem.groupId!==gid;
                if(isLastOfGroup&&total>effectiveLimit){
                  out.push({type:'show-more',id:`show-more-${gid}`,label:collapsed?`See all (${total})`:'See less',groupId:gid,isIndented:true});
                }
                continue;
              }
              out.push(item);
            }
            res=out;
          }
        }
        const pinnedOrdered=runtimeEnabled&&sidebarProjectPinEnabled?reorderPinnedSectionItems(res):res;
        let forceOpened=pinnedOrdered;
        if(runtimeEnabled&&!args?.archivedOnly&&(sidebarForceExpandAll||sidebarExpandedProjects.size>0)&&Array.isArray(pinnedOrdered)){
          const groupMeta=new Map();
          for(const g of args?.groups||[]){
            if(g?.id&&g.id!=='standalone')groupMeta.set(g.id,{items:Array.isArray(g.items)?g.items:[],pinned:false});
          }
          for(const w of args?.pinnedWorkspaces||[]){
            if(w?.id)groupMeta.set(w.id,{items:Array.isArray(w.items)?w.items:[],pinned:true});
          }
          const outOpen=[];
          for(let i=0;i<pinnedOrdered.length;i++){
            const item=pinnedOrdered[i];
            if(item?.type==='header'||item?.type==='project-header'){
              const rawId=typeof item.projectId==='string'&&item.projectId?item.projectId:(typeof item.id==='string'?item.id:'');
              const pid=rawId.startsWith('header-')?rawId.slice(7):rawId;
              const meta=pid?groupMeta.get(pid):null;
              const shouldExpand=Boolean(meta&&(sidebarForceExpandAll||sidebarExpandedProjects.has(pid))&&!sidebarCollapsedProjects.has(pid));
              if(shouldExpand){
                outOpen.push({...item,isCollapsed:false});
                const existingIds=new Set();
                for(let j=i+1;j<pinnedOrdered.length;j++){
                  const nxt=pinnedOrdered[j];
                  if(!nxt||nxt.type==='header'||nxt.type==='project-header'||nxt.type==='section-header'||nxt.type==='spacer')break;
                  if(nxt.type==='row'&&nxt.cascadeId)existingIds.add(nxt.cascadeId);
                }
                if(existingIds.size===0&&meta.items.length>0){
                  for(const it of meta.items){
                    if(!it?.cascadeId)continue;
                    outOpen.push({
                      type:'row',
                      id:it.cascadeId,
                      cascadeId:it.cascadeId,
                      isIndented:true,
                      groupId:pid,
                      ...(meta.pinned?{folderId:pid}:{})
                    });
                  }
                }
                continue;
              }
            }
            outOpen.push(item);
          }
          forceOpened=outOpen;
        }
        const withBtw=runtimeEnabled&&btwSubtreeEnabled?injectBtwChildRows(forceOpened,args):forceOpened;
        if(runtimeEnabled&&!args?.archivedOnly&&sidebarCollapsedProjects.size>0&&Array.isArray(withBtw)){
          const collapsedOut=[];
          let curHeaderPid='';
          for(const item of withBtw){
            if(item?.type==='section-header'||item?.type==='spacer'){
              curHeaderPid='';
              collapsedOut.push(item);
              continue;
            }
            if(item?.type==='header'||item?.type==='project-header'){
              const rawId=typeof item.projectId==='string'&&item.projectId?item.projectId:(typeof item.id==='string'?item.id:'');
              const pid=rawId.startsWith('header-')?rawId.slice(7):rawId;
              curHeaderPid=pid;
              collapsedOut.push(pid&&sidebarCollapsedProjects.has(pid)?{...item,isCollapsed:true}:item);
              continue;
            }
            if(item?.type==='row'||item?.type==='show-more'){
              const rowPid=item.folderId||(item.isIndented&&item.groupId&&item.groupId!=='pinned'&&item.groupId!=='standalone'?item.groupId:'')||(item.isIndented?curHeaderPid:'');
              if(rowPid&&sidebarCollapsedProjects.has(rowPid))continue;
            }
            collapsedOut.push(item);
          }
          return collapsedOut;
        }
        return withBtw;
      };
      globalThis[itemsName]=runtimeEnabled&&(sidebarProjectLimit!==0||sidebarProjectPinEnabled||btwSubtreeEnabled||sidebarDrawersEnabled||sidebarCollapsedProjects.size>0||sidebarExpandedProjects.size>0||sidebarForceExpandAll)?wrappedSidebarItems:originalSidebarItems;
    }
    const dataName=hookNames.sidebarData;
    if(dataName&&typeof globalThis[dataName]==='function'){
      originalSidebarData ||= globalThis[dataName];
      // No React hooks here: this hook is swapped in after the sidebar may have mounted, and extra hooks crash it (React #311 white screen).
      wrappedSidebarData ||= function(args){
        let next=args;
        const pinned=runtimeEnabled&&sidebarProjectPinEnabled&&args&&args.includePinnedSection&&!args.archivedOnly&&(!Array.isArray(args.pinnedProjectIds)||args.pinnedProjectIds.length===0)?persistedSidebarValue('pinnedProjectIds'):null;
        if(Array.isArray(pinned)){
          const order=persistedSidebarValue('pinned_workspace_row_order');
          next={
            ...args,
            pinnedProjectIds:[...new Set(pinned.filter(id=>typeof id==='string'))],
            pinnedConversationProjectIds:args.pinnedConversationProjectIds??{},
            pinnedWorkspaceRowOrder:args.pinnedWorkspaceRowOrder??(order&&typeof order==='object'&&!Array.isArray(order)?order:{})
          };
        }
        if(runtimeEnabled&&sidebarEmptyProjectsEnabled&&next){
          const groups=keepEmptyProjectGroups(next);
          if(groups!==next.groups)next={...next,groups};
        }
        return originalSidebarData.call(this,next);
      };
      globalThis[dataName]=runtimeEnabled&&(sidebarProjectPinEnabled||sidebarEmptyProjectsEnabled)?wrappedSidebarData:originalSidebarData;
    }
    const headerName=hookNames.projectHeader;
    if(headerName&&typeof globalThis[headerName]==='function'){
      originalProjectHeader ||= globalThis[headerName];
      wrappedProjectHeader ||= function(props){
        const usePinnedIds=hookNames.pinnedProjectsHook?globalThis[hookNames.pinnedProjectsHook]:null;
        const useTogglePin=hookNames.togglePinProjectHook?globalThis[hookNames.togglePinProjectHook]:null;
        const pinnedPair=typeof usePinnedIds==='function'?usePinnedIds():null;
        const togglePin=typeof useTogglePin==='function'?useTogglePin():null;
        if(!runtimeEnabled||!sidebarProjectPinEnabled||!props?.projectId||props.onTogglePin||!Array.isArray(pinnedPair?.[0])||typeof togglePin!=='function'){
          return originalProjectHeader.call(this,props);
        }
        const isPinned=pinnedPair[0].includes(props.projectId);
        return originalProjectHeader.call(this,{
          ...props,
          isPinned,
          onTogglePin:togglePin,
          ...(isPinned&&!props.isPinned?{onPointerDown:undefined}:{})
        });
      };
      globalThis[headerName]=runtimeEnabled&&sidebarProjectPinEnabled?wrappedProjectHeader:originalProjectHeader;
    }
  }
  function setSidebarProjectLimit(limit){
    const next=[0,1,2,3,4,5,10,-1].includes(limit)?limit:0;
    const changed=sidebarProjectLimit!==next;
    sidebarProjectLimit=next;
    syncSidebarHooks();
    if(changed)refreshSidebarList();
  }
  function setSidebarProjectPin(enabled){
    const next=enabled===true;
    const changed=sidebarProjectPinEnabled!==next;
    sidebarProjectPinEnabled=next;
    syncSidebarHooks();
    if(changed)refreshSidebarList();
  }
  // Antigravity's redesigned sidebar drops projects with no conversations, so a new project stays hidden until its first chat.
  const keptEmptyGroups=new WeakMap();
  function keepEmptyProjectGroups(args){
    const groups=args.groups;
    if(args.archivedOnly||args.groupBy!=='project'||!Array.isArray(groups)||!Array.isArray(args.projects))return groups;
    const hit=keptEmptyGroups.get(groups);
    // Same output for the same input, or the native useMemo recomputes on every render.
    if(hit&&hit.projects===args.projects)return hit.out;
    const live=new Set(args.projects.filter(p=>p?.project?.id&&!p.project.archived&&!p.project.coordinator).map(p=>p.project.id));
    const marked=groups.map(g=>g&&!g.keepWhenEmpty&&live.has(g.id)&&Array.isArray(g.items)&&g.items.length===0?{...g,keepWhenEmpty:true}:g);
    const out=marked.some((g,i)=>g!==groups[i])?marked:groups;
    keptEmptyGroups.set(groups,{projects:args.projects,out});
    return out;
  }
  function setSidebarEmptyProjects(enabled){
    const next=enabled===true;
    const changed=sidebarEmptyProjectsEnabled!==next;
    sidebarEmptyProjectsEnabled=next;
    syncSidebarHooks();
    if(changed)refreshSidebarList();
  }
  function setSidebarDrawers(enabled){
    const next=enabled===true;
    const changed=sidebarDrawersEnabled!==next;
    sidebarDrawersEnabled=next;
    if(!next){
      sidebarCollapsedProjects.clear();
      sidebarExpandedProjects.clear();
      sidebarForceExpandAll=false;
    }
    syncSidebarHooks();
    if(changed)refreshSidebarList();
  }
  function setSidebarFoldState({collapsedProjectIds,expandedProjectIds,expandAll}={}){
    let changed=false;
    if(Array.isArray(collapsedProjectIds)){
      const cleaned=new Set(collapsedProjectIds.map(x=>typeof x==='string'?x.trim():'').filter(Boolean));
      if(cleaned.size!==sidebarCollapsedProjects.size||[...cleaned].some(id=>!sidebarCollapsedProjects.has(id))){
        sidebarCollapsedProjects.clear();
        for(const id of cleaned)sidebarCollapsedProjects.add(id);
        changed=true;
      }
    }
    if(Array.isArray(expandedProjectIds)){
      const cleanedExp=new Set(expandedProjectIds.map(x=>typeof x==='string'?x.trim():'').filter(Boolean));
      if(cleanedExp.size!==sidebarExpandedProjects.size||[...cleanedExp].some(id=>!sidebarExpandedProjects.has(id))){
        sidebarExpandedProjects.clear();
        for(const id of cleanedExp)sidebarExpandedProjects.add(id);
        changed=true;
      }
    }
    if(typeof expandAll==='boolean'&&sidebarForceExpandAll!==expandAll){
      sidebarForceExpandAll=expandAll;
      changed=true;
    }
    syncSidebarHooks();
    if(changed)refreshSidebarList();
    return sidebarDrawerSnapshot();
  }
  function sidebarDrawerSnapshot(){
    return {
      projectIds:[...sidebarProjectCounts.keys()],
      countsByProject:Object.fromEntries(sidebarProjectCounts),
      loosePinnedCount:sidebarLoosePinnedCount,
      collapsedProjectIds:[...sidebarCollapsedProjects],
      expandedProjectIds:[...sidebarExpandedProjects],
      forceExpandAll:sidebarForceExpandAll
    };
  }
  function useConversationProjectPin(cascadeId){
    const usePinnedIds=hookNames.pinnedProjectsHook?globalThis[hookNames.pinnedProjectsHook]:null;
    const useTogglePin=hookNames.togglePinProjectHook?globalThis[hookNames.togglePinProjectHook]:null;
    if(typeof usePinnedIds!=='function'||typeof useTogglePin!=='function')return null;
    const pinnedPair=usePinnedIds();
    const togglePin=useTogglePin();
    if(!runtimeEnabled||!sidebarProjectPinEnabled||!cascadeId||!Array.isArray(pinnedPair?.[0])||typeof togglePin!=='function')return null;
    const summary=store()?.getState?.()?.trajectorySummaries?.summaries?.[cascadeId];
    const projectId=String(summary?.trajectoryMetadata?.projectId||summary?.projectId||'').trim();
    if(!projectId||projectId==='outside-of-project')return null;
    return {projectId,pinned:pinnedPair[0].includes(projectId),toggle:()=>togglePin(projectId)};
  }
  function setEnabled(enabled){const prev=runtimeEnabled;runtimeEnabled=enabled!==false;if(!runtimeEnabled){cancelEdit();suspendedEdits.clear();}globalThis.__agyInlineImages?.setEnabled?.(runtimeEnabled&&inlineImagesEnabled);setStageUpdates(stageUpdatesEnabled);syncSidebarHooks();if(prev!==runtimeEnabled)refreshSidebarList();}
  function setStageUpdates(enabled){
    stageUpdatesEnabled=enabled===true;installRequestOverrides();
    if(typeof globalThis[hookNames.segment]==='function'){
      originalSegmentRender ||= globalThis[hookNames.segment];
      stageSegmentRender ||= function(...args){
        const result=originalSegmentRender(...args);
        if(!runtimeEnabled||!stageUpdatesEnabled||result?.body?.type!=='collapsible')return result;
        const groups=result.body.content?.groups||[];
        const isUpdate=g=>g.type==='step'&&g.step?.step?.case==='plannerResponse'&&g.step.step.value?.response?.trim();
        const leading=result.leadingSteps||[],updates=leading.filter(isUpdate);
        if(!updates.length&&!groups.some(isUpdate))return result;
        // While running, retain native text/tool order without the outer fold.
        // On completion, move the leading updates into that fold as well.
        // The native tail contains the final answer and stays outside it.
        const active=result.body.isActive||args[0]?.isRunning&&args[0]?.isLastTurn&&args[0]?.segment?.isLatest;
        if(active)return{...result,body:{type:'inline',content:result.body.content}};
        return{...result,leadingSteps:leading.filter(g=>!isUpdate(g)),body:{...result.body,
          defaultExpanded:false,isActive:false,triggerVisible:true,
          content:{...result.body.content,groups:[...updates,...groups]}}};
      };
      globalThis[hookNames.segment]=runtimeEnabled&&stageUpdatesEnabled?stageSegmentRender:originalSegmentRender;
    }
  }
  function installPage(component) {
    const r=router(); if (!r || typeof VD!=='function') return false;
    const onPowertools=typeof location!=='undefined'&&location.pathname==='/powertools';
    const existing=r.routesById?.['/manager-layout/manager-landing-layout/powertools'];
    if (existing) {
      existing.update({component});
      if(onPowertools)void r.navigate({to:'/customizations',replace:true}).then(()=>r.navigate({to:'/powertools',replace:true}));
      return true;
    }
    if(!onPowertools&&(r.state?.isLoading||r.state?.status==='pending'||r.state?.pendingMatches?.length))return false;
    const parent=r.routesById?.['/manager-layout/manager-landing-layout'];
    if (!parent) return false;
    const pending=parent.children.find(route=>route.options.path==='/powertools');
    if(pending)pending.update({component});else parent.addChildren([...parent.children,VD({getParentRoute:()=>parent,path:'/powertools',component})]);
    r.routeTree = null;
    r.update({routeTree:r.options.routeTree});
    if(onPowertools||(Array.isArray(r.state?.matches)&&!r.state.matches.length))void r.load();
    return true;
  }
  // The reply after the last tool call (within the latest user turn) is the final answer; earlier planner text is progress chatter.
  function latestTurnReplyFromSteps(steps) {
    let trailing = [], lastText = '';
    for (const item of Array.isArray(steps) ? steps : []) {
      const c = item?.step?.case, v = item?.step?.value;
      if (!c || ['systemMessage', 'checkpoint', 'ephemeralMessage'].includes(c)) continue;
      if (c === 'userInput') {
        trailing = [];
        lastText = '';
        continue;
      }
      const text = String(c === 'plannerResponse' ? (v?.modifiedResponse || v?.response || '') : c === 'notifyUser' ? (v?.message || '') : '').trim();
      if (text) lastText = text;
      const resets = c === 'plannerResponse' ? Boolean(v?.toolCalls?.length) : c !== 'notifyUser';
      if (resets) trailing = [];
      else if (text) trailing.push(text);
    }
    const terminalReply = trailing.join('\n\n').trim();
    return {
      terminalReply,
      finalReply: (terminalReply || lastText).trim()
    };
  }
  function finalResponseFromSteps(steps) {
    return latestTurnReplyFromSteps(steps).finalReply;
  }
  // Like finalResponseFromSteps, but only within the latest user turn of a whole trajectory.
  function latestTurnReplyFromSteps(steps) {
    let trailing = [], lastText = '';
    for (const item of Array.isArray(steps) ? steps : []) {
      const c = item?.step?.case, v = item?.step?.value;
      if (!c || ['systemMessage', 'checkpoint', 'ephemeralMessage'].includes(c)) continue;
      if (c === 'userInput') { trailing = []; lastText = ''; continue; }
      const text = String(c === 'plannerResponse' ? (v?.modifiedResponse || v?.response || '') : c === 'notifyUser' ? (v?.message || '') : '').trim();
      if (text) lastText = text;
      const resets = c === 'plannerResponse' ? Boolean(v?.toolCalls?.length) : c !== 'notifyUser';
      if (resets) trailing = [];
      else if (text) trailing.push(text);
    }
    const terminalReply = trailing.join('\n\n').trim();
    return { terminalReply, finalReply: (terminalReply || lastText).trim() };
  }
  function finalResponseText(element) {
    for (let node = fiber(element); node; node = node.return) {
      const steps = node.memoizedProps?.steps;
      if (Array.isArray(steps) && steps.length) return finalResponseFromSteps(steps);
    }
    return '';
  }
  function userMessage(element) {
    for (let node = fiber(element); node; node = node.return) {
      const props = node.memoizedProps;
      if (props?.step?.items && props.metadata && props.cascadeId) return props;
    }
    return null;
  }
  function navigateTurn(turn) {
    const source=document.querySelector('[data-testid="user-input-step"],[data-testid="agent-response"]');
    const nav=providers(source).find(p=>typeof p.value?.jumpTo==='function'&&Array.isArray(p.value.turns))?.value;
    const index=nav?.turns.findIndex(item=>item.startStepIndex===turn.stepIndexStart)??-1;
    if(index>=0){nav.jumpTo(index);return true;}
    for(const element of document.querySelectorAll('[data-testid="user-input-step"]')){
      const message=userMessage(element);
      if(message&&HU(message.metadata)===turn.stepIndexStart){element.scrollIntoView({behavior:'smooth',block:'start'});return true;}
    }
    return false;
  }
  function replaceText(items, text) {
    let inserted = false;
    const result = stripHiddenTailItems(items || []).flatMap(item => {
      if (item.chunk?.case !== 'text') return [item];
      if (inserted) return [];
      inserted = true;
      return [{ ...item, chunk: { case: 'text', value: text } }];
    });
    if (!inserted) result.unshift({ chunk: { case: 'text', value: text } });
    return result;
  }
  async function editAndResend(element, text) {
    if (!text.trim()) throw new Error('请输入消息');
    const message = userMessage(element);
    const context = providers(element).find(p => typeof p.value?.sendMessage === 'function' && p.value?.stepHandler)?.value;
    if (!message || !context?.stepHandler?.revertToIndex) throw new Error('当前消息不支持编辑');
    const stepIndex = HU(message.metadata);
    const items = replaceText(message.step.items, text);
    let reverted = false;
    try {
      // This option explicitly preserves workspace files.
      await context.stepHandler.revertToIndex(message.cascadeId, stepIndex - 1, { conversationOnly: true });
      reverted = true;
      await context.sendMessage({ type: 1, cascadeId: message.cascadeId, items, media: message.step.media || [], resend: 'edit',
        commentOverrides: { artifactComments: message.step.artifactComments || [], fileDiffComments: message.step.fileDiffComments || [], fileComments: message.step.fileComments || [] } });
      return { conversationId: message.cascadeId, replacedStepIndex: stepIndex };
    } catch (error) {
      if (reverted) {
        const box = context.inputBoxRef?.current;
        const editor = box?.lexicalRef?.current;
        if (editor && typeof IJ === 'function' && typeof LN === 'function') {
          editor.setEditorState(IJ(editor, LN(items)));
          box.setMediaAttachments?.(message.step.media || []);
        }
      }
      throw error;
    }
  }
  async function forkPoint(conversationId, stepIndex) {
    if (stepIndex === -1) return -1;
    const data = await service().getCascadeTrajectory({ cascadeId: conversationId });
    const steps = data.trajectory.steps;
    const next = steps.find(step => HU(step.metadata) > stepIndex && step.step?.case === 'userInput');
    return next ? HU(next.metadata) - 1 : -1;
  }
  function nextBranchTitle(sourceTitle, existingTitles = []) {
    const base = String(sourceTitle || '').trim().replace(/\s*\(\d+\)$/, '').trim() || '分支会话';
    const taken = new Set((existingTitles || []).map(item => String(item || '').trim()).filter(Boolean));
    let index = 1;
    while (taken.has(`${base} (${index})`)) index++;
    return `${base} (${index})`;
  }
  async function renameForkedConversation(sourceId, newId, fallbackTitle = '') {
    if (!sourceId || !newId || sourceId === newId) return null;
    const svc = service();
    if (typeof svc.updateConversationAnnotations !== 'function') return null;
    const map = store()?.getState()?.trajectorySummaries?.summaries || {};
    const sourceEntry = map[sourceId];
    const domSourceTitle = typeof document !== 'undefined'
      ? document.querySelector?.(`a[href="/c/${sourceId}"],a[href^="/c/${sourceId}?"]`)?.textContent?.trim()
      : '';
    const sourceTitle = (sourceEntry?.annotations?.title || sourceEntry?.summary || domSourceTitle || fallbackTitle || '').trim();
    const summaryTitles = Object.values(map).map(entry => (entry?.annotations?.title || entry?.summary || '').trim());
    const domTitles = typeof document !== 'undefined'
      ? [...(document.querySelectorAll?.('a[href^="/c/"]') || [])].map(el => el.textContent?.trim())
      : [];
    const title = nextBranchTitle(sourceTitle, [...summaryTitles, ...domTitles]);
    const annotations = typeof YF === 'object' && YF?.ConversationAnnotationsSchema && typeof Wb === 'function'
      ? Wb(YF.ConversationAnnotationsSchema, { title })
      : { title };
    const apply = () => svc.updateConversationAnnotations([newId], annotations, true);
    try { await apply(); } catch {}
    if (typeof setTimeout === 'function') setTimeout(() => { void Promise.resolve(apply()).catch(() => {}); }, 450);
    return title;
  }
  function isSubagentForkError(error) {
    return /invoked subagents/i.test(String(error?.message || error || ''));
  }
  async function forkViaSideQuestion(conversationId, targetStepIndex = -1) {
    const svc = service();
    if (typeof svc.startCascade !== 'function' || typeof svc.forkConversation !== 'function') {
      throw new Error('Side question fork promotion is unavailable');
    }
    const sqId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`;
    const baseTrajectoryIdentifier = typeof I === 'object' && I?.BaseTrajectoryIdentifierSchema && typeof Wb === 'function'
      ? Wb(I.BaseTrajectoryIdentifierSchema, { identifier: { case: 'cascadeId', value: conversationId } })
      : { identifier: { case: 'cascadeId', value: conversationId } };
    let started = false;
    try {
      await svc.startCascade({
        cascadeId: sqId,
        trajectoryType: 22,
        source: 1,
        baseTrajectoryIdentifier
      });
      started = true;
      return await svc.forkConversation({
        sourceCascadeId: sqId,
        forkAtStepIndex: targetStepIndex,
        targetForkWorkspace: 1
      });
    } finally {
      if (started && typeof svc.deleteCascadeTrajectory === 'function') {
        try { await svc.deleteCascadeTrajectory(sqId); } catch {}
      }
    }
  }
  async function fork(conversationId, stepIndex = -1, { exact = false, autoRename = true, allowSideQuestionFallback = true } = {}) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(conversationId || '') || !Number.isInteger(stepIndex) || stepIndex < -1) throw new Error('Invalid fork point');
    if (!exact) stepIndex = await forkPoint(conversationId, stepIndex);
    const svc = service();
    let response, promotedViaSideQuestion = false;
    try {
      response = await svc.forkConversation({ sourceCascadeId: conversationId, forkAtStepIndex: stepIndex, targetForkWorkspace: 1 });
    } catch (error) {
      if (!allowSideQuestionFallback || !isSubagentForkError(error) || typeof svc.startCascade !== 'function') throw error;
      response = await forkViaSideQuestion(conversationId, stepIndex);
      promotedViaSideQuestion = true;
    }
    if (!response?.newCascadeId) throw new Error('Antigravity returned no forked conversation');
    if (autoRename) await renameForkedConversation(conversationId, response.newCascadeId);
    return { conversationId: response.newCascadeId, projectId: response.newProjectId || '', forkedAtStepIndex: response.forkedAtStepIndex, warnings: response.warnings || [], promotedViaSideQuestion };
  }
  async function hydrateMedia(media,stepHandler){
    return (await Promise.all((media||[]).map(async item=>{
      if(item?.uri&&!(item.payload?.case==='inlineData'&&item.payload.value?.length>0)){
        const url=stepHandler?.resolveArtifactUrl?.(item.uri);
        if(url&&typeof fetch==='function'){
          try{const res=await fetch(url);if(res.ok){const bytes=new Uint8Array(await res.arrayBuffer());return{...item,uri:'',payload:{case:'inlineData',value:bytes}};}}catch{}
        }
      }
      return item;
    }))).filter(Boolean);
  }
  const suspendedEdits=new Map();
  function snapshotEditorState(editor){
    const state=editor?.getEditorState?.();
    let json=null;
    try{const raw=state?.toJSON?.();if(raw&&typeof raw==='object')json=JSON.stringify(raw);}catch{}
    return{state,json};
  }
  function applyEditorSnapshot(editor,snapshot){
    if(!editor?.setEditorState||!snapshot)return;
    try{
      if(snapshot.json&&typeof IJ==='function'){editor.setEditorState(IJ(editor,snapshot.json));return;}
    }catch{}
    try{if(snapshot.state)editor.setEditorState(snapshot.state);}catch{}
  }
  function restoreComposerHome(record){
    if(!record)return;
    try{
      if(record.inputBox&&record.homeParent&&record.homeParent.isConnected!==false){
        const refNode=record.homeNext?.parentNode===record.homeParent?record.homeNext:null;
        if(record.inputBox.parentNode!==record.homeParent||record.inputBox.nextSibling!==refNode){
          record.homeParent.insertBefore(record.inputBox,refNode);
        }
      }
      record.inlineHost?.remove?.();
      record.element?.removeAttribute?.('data-agy-editing-target');
    }catch{}
  }
  // The client's own "Send message" setting (Enter or Cmd/Ctrl+Enter), read from its app storage.
  let sendShortcut='enter';
  function refreshSendShortcut(){
    try{void Promise.resolve(globalThis.nativeStorage?.getItems?.()).then(items=>{sendShortcut=items?.sendMessageShortcut==='modEnter'?'modEnter':'enter';}).catch(()=>{});}catch{}
  }
  function isSendKey(event){
    if(event.key!=='Enter'||event.shiftKey||event.altKey||event.isComposing||event.keyCode===229)return false;
    const mod=Boolean(event.metaKey||event.ctrlKey);
    return sendShortcut==='modEnter'?mod:!mod;
  }
  function editDraftSnapshots(){
    return [pendingEdit?.savedSnapshot,...[...suspendedEdits.values()].flatMap(edit=>[edit.savedSnapshot,edit.editSnapshot])].filter(Boolean);
  }
  function restoreFailedEditDraft(edit, items, media){
    try{
      const draft=globalThis.__agyLongPaste?.editorItems?.(edit.editor)||[];
      const divider=draft.length?[{chunk:{case:'text',value:'\n\n---\n[编辑重发失败，以下内容尚未发送]\n'}}]:[];
      edit.editor.setEditorState(IJ(edit.editor,LN([...draft,...divider,...items])));
      const restored=[...(edit.savedMedia||[])];
      for(const item of media)if(!restored.includes(item))restored.push(item);
      edit.box?.setMediaAttachments?.(restored);
    }catch{}
  }
  function inlineEditText(edit){

    try{
      const collect=node=>{
        if(!node||typeof node!=='object')return '';
        const paste=globalThis.__agyLongPaste?.originalForNode?.(node);
        if(paste!=null)return paste;
        const inlineNum=globalThis.__agyInlineImages?.parseMentionNodeInlineNumber?.(node);
        if(inlineNum)return `[Image #${inlineNum}]`;
        if(node.type==='linebreak')return '\n';
        if(typeof node.text==='string')return node.text;
        return Array.isArray(node.children)?node.children.map(collect).join(node.type==='root'?'\n':''):'';
      };
      const root=edit.editor?.getEditorState?.()?.toJSON?.()?.root;
      let hasPastedText=false;
      const findPaste=node=>{if(!node||typeof node!=='object')return;if(globalThis.__agyLongPaste?.originalForNode?.(node)!=null)hasPastedText=true;for(const child of node.children||[])findPaste(child);};
      findPaste(root);
      const text=collect(root);
      if(text)return hasPastedText?text:text.trim();
    }catch{}
    const ce=edit.inlineHost?.querySelector?.('[contenteditable="true"]');
    return String(ce?.innerText??ce?.textContent??'').trim();
  }
  // A conversation restored before our hook loaded keeps the original send closure, so the edit
  // never reaches wrappedSend and lands at the bottom. Revert and resend here instead.
  async function submitPendingEditDirectly(edit){
    if(!edit||pendingEdit!==edit||edit.submitting||typeof edit.sendMessage!=='function')return false;
    edit.submitting=true;
    let longPaste,text,reverted=false;
    try{
      const snapshot=snapshotEditorState(edit.editor);
      text=inlineEditText(edit);
      const rawMedia=[...(edit.box?.getMediaAttachments?.()||[])];
      const editorItems=globalThis.__agyLongPaste?.editorItems?.(edit.editor);
      if(!text&&!rawMedia.length&&!editorItems)return false;
      const sourceItems=editorItems||replaceText(edit.messageItems||[],text);
      const prepared=runtimeEnabled&&inlineImagesEnabled
        ?globalThis.__agyInlineImages?.prepareOutgoingPayload?.({cascadeId:edit.cascadeId,items:sourceItems,media:rawMedia})
        :null;
      let items=prepared?.payload?.items||sourceItems;
      let media=prepared?.payload?.media||rawMedia;
      longPaste=globalThis.__agyLongPaste?.prepareOutgoingPayload?.({cascadeId:edit.cascadeId,items,media},edit.box);
      if(longPaste){
        const built=await longPaste.build(()=>pendingEdit===edit);
        if(pendingEdit!==edit||snapshotEditorState(edit.editor).json!==snapshot.json)return false;
        ({items,media}=built);
      }
      await cancelInvocation(edit.cascadeId);
      if(pendingEdit!==edit)return false;
      edit.rewinding=true;
      await edit.stepHandler.revertToIndex(edit.cascadeId,edit.stepIndex-1,{conversationOnly:true});
      reverted=true;
      if(pendingEdit===edit)finishEdit(edit,true);
      else if(getSuspendedEdit(edit.cascadeId)?.source===edit)clearSuspendedEdits(edit.cascadeId);
      await edit.sendMessage({type:1,cascadeId:edit.cascadeId,items,media,resend:'edit',commentOverrides:edit.comments});
      globalThis.__agyInlineImages?.onMessageSent?.(edit.cascadeId);
      longPaste?.commit?.();
      return true;
    }catch(error){
      if(reverted)restoreFailedEditDraft(edit,items,media);
      if(longPaste)longPaste.recover();
      else if(text)globalThis.__agyLongPaste?.recoverSendFailure?.(text);
      throw error;
    }finally{edit.submitting=false;edit.rewinding=false;}
  }
  function mountInlineEdit({element,cascadeId,stepIndex,messageItems,chatCtx,optCtx,box,editor,inputBox,homeParent,homeNext,savedSnapshot,savedMedia,comments,label,cancelLabel}){
    refreshSendShortcut();
    let inlineHost=null;
    if(inputBox&&homeParent&&typeof document.createElement==='function'){
      inlineHost=document.createElement('div');
      inlineHost.dataset.agyEditorSlot='';
      inlineHost.dataset.testid='agy-inline-edit-host';
      inlineHost.className='w-full flex flex-col gap-1.5';
      const header=document.createElement('div');
      header.dataset.testid='agy-edit-banner';
      header.className='flex items-center justify-between gap-2 px-1 text-sm text-muted-foreground select-none';
      const title=document.createElement('span');
      title.className='truncate';
      title.textContent=label;
      const cancelButton=document.createElement('button');
      cancelButton.type='button';
      cancelButton.dataset.testid='agy-edit-cancel';
      cancelButton.className='shrink-0 px-2 py-0.5 rounded-md border border-border bg-card text-foreground hover:bg-secondary transition-colors cursor-pointer';
      cancelButton.textContent=cancelLabel;
      cancelButton.addEventListener('click',event=>{event.stopPropagation();cancelEdit();});
      header.append(title,cancelButton);
      inlineHost.append(header);
      inlineHost.addEventListener('keydown',event=>{
        if(event.key==='Escape'&&!event.defaultPrevented&&!document.querySelector?.('[role="listbox"],[role="menu"],[data-select-popup],[data-testid="agy-context-popup"],[data-testid="agy-stats-popup"]')){
          event.preventDefault();event.stopPropagation();cancelEdit();
        }
      });
      const takeOver=event=>{const edit=pendingEdit;event.preventDefault();event.stopImmediatePropagation?.();event.stopPropagation();void submitPendingEditDirectly(edit).catch(()=>{});};
      const ownsEdit=()=>pendingEdit?.inlineHost===inlineHost&&typeof pendingEdit.sendMessage==='function';
      inlineHost.addEventListener('keydown',event=>{
        if(ownsEdit()&&isSendKey(event)&&event.target?.closest?.('[contenteditable="true"]')&&!document.querySelector?.('[role="listbox"],[role="menu"],[data-select-popup]'))takeOver(event);
      },true);
      inlineHost.addEventListener('click',event=>{
        const send=event.target?.closest?.('[data-testid="send-button"]');
        if(ownsEdit()&&send&&!send.disabled)takeOver(event);
      },true);
      element.setAttribute?.('data-agy-editing-target','');
      if(element.prepend)element.prepend(inlineHost);else element.insertBefore?.(inlineHost,element.firstChild||null);
      inlineHost.append(inputBox);
    }
    pendingEdit={cascadeId,stepIndex,messageItems:Array.isArray(messageItems)?messageItems:[],element,box,editor,inputBox,homeParent,homeNext,inlineHost,stepHandler:chatCtx.stepHandler,sendMessage:typeof chatCtx.sendMessage==='function'?chatCtx.sendMessage.bind(chatCtx):null,optimistic:optCtx,savedEditorState:savedSnapshot?.state,savedSnapshot,savedMedia,comments,label,cancelLabel};
    installRequestOverrides(element);notifyEdit();
    editor.focus?.();(inlineHost||box.getInputCardElement?.())?.scrollIntoView?.({behavior:'smooth',block:'nearest'});
    return pendingEdit;
  }
  function suspendEdit(){
    if(!pendingEdit)return null;
    const current=pendingEdit;pendingEdit=null;
    const editSnapshot=snapshotEditorState(current.editor);
    const editMedia=[...(current.box?.getMediaAttachments?.()||[])];
    const record={
      cascadeId:current.cascadeId,
      source:current,
      stepIndex:current.stepIndex,
      editSnapshot,
      editMedia,
      savedSnapshot:current.savedSnapshot,
      savedMedia:current.savedMedia,
      comments:current.comments,
      label:current.label,
      cancelLabel:current.cancelLabel
    };
    suspendedEdits.set(current.cascadeId,record);
    restoreComposerHome(current);
    applyEditorSnapshot(current.editor,current.savedSnapshot);
    try{current.box?.setMediaAttachments?.(current.savedMedia||[]);}catch{}
    installRequestOverrides();notifyEdit();
    return record;
  }
  function getSuspendedEdit(cascadeId){return cascadeId?suspendedEdits.get(cascadeId)||null:null;}
  function clearSuspendedEdits(cascadeId){if(cascadeId)suspendedEdits.delete(cascadeId);else suspendedEdits.clear();}
  function cancelEdit({restoreDraft=true}={}){
    if(!pendingEdit||pendingEdit.rewinding)return false;
    return finishEdit(pendingEdit,restoreDraft);
  }
  function finishEdit(current,restoreDraft){
    pendingEdit=null;suspendedEdits.delete(current.cascadeId);restoreComposerHome(current);installRequestOverrides();
    if(restoreDraft){
      applyEditorSnapshot(current.editor,current.savedSnapshot);
      try{current.box?.setMediaAttachments?.(current.savedMedia||[]);}catch{}
    }
    notifyEdit();return true;
  }
  async function beginEdit(element,{label='正在编辑此条消息（发送后将从此处重新生成）',cancelLabel='取消',pastedText}={}){
    const message=userMessage(element);
    const list=providers(element);
    const chatCtx=list.find(p=>p.value?.stepHandler?.revertToIndex)?.value;
    const ibCtx=list.find(p=>p.value?.inputBoxRef&&typeof p.value?.getLexicalEditor==='function')?.value;
    const optCtx=list.find(p=>typeof p.value?.applyOptimisticRevert==='function')?.value;
    const box=ibCtx?.inputBoxRef?.current||chatCtx?.inputBoxRef?.current;
    const editor=box?.lexicalRef?.current||ibCtx?.getLexicalEditor?.();
    if(!message||!chatCtx?.stepHandler?.revertToIndex||!box||!editor||typeof IJ!=='function'||typeof LN!=='function')throw new Error('当前消息不支持编辑');
    if(pastedText&&pendingEdit?.cascadeId===message.cascadeId)throw new Error('请先完成或取消当前消息的编辑');
    const messageItems=stripHiddenTailItems(message.step.items||[]);
    const cleanEditItems=globalThis.__agyLongPaste?.draftSentPastes?.(messageItems,editor,box,pastedText)??messageItems;
    const stepIndex=HU(message.metadata);
    const view=element.closest?.('[data-testid="conversation-view"]');
    const inputBox=view?.querySelector?.('[data-testid="agent-input-box"]')||box.getInputCardElement?.()?.closest?.('[data-testid="agent-input-box"]')||null;
    const sameConvo=pendingEdit?.cascadeId===message.cascadeId;
    const priorSuspended=!sameConvo?suspendedEdits.get(message.cascadeId):null;
    suspendedEdits.delete(message.cascadeId);
    const savedSnapshot=sameConvo?pendingEdit.savedSnapshot:priorSuspended?priorSuspended.savedSnapshot:snapshotEditorState(editor);
    const savedMedia=sameConvo?pendingEdit.savedMedia:priorSuspended?priorSuspended.savedMedia:[...(box.getMediaAttachments?.()||[])];
    const homeParent=sameConvo&&pendingEdit.homeParent?pendingEdit.homeParent:inputBox?.parentElement||null;
    const homeNext=sameConvo&&pendingEdit.homeParent?pendingEdit.homeNext:inputBox?.nextSibling||null;
    if(pendingEdit){
      if(pendingEdit.cascadeId!==message.cascadeId)suspendEdit();
      else{pendingEdit.inlineHost?.remove?.();pendingEdit.element?.removeAttribute?.('data-agy-editing-target');}
    }
    editor.setEditorState(IJ(editor,LN(cleanEditItems)));
    const media=await hydrateMedia(message.step.media,chatCtx.stepHandler);
    box.setMediaAttachments?.(media);
    chatCtx.restoreReviewComments?.({cascadeId:message.cascadeId,comments:message.step});
    return mountInlineEdit({
      element,cascadeId:message.cascadeId,stepIndex,messageItems,chatCtx,optCtx,box,editor,inputBox,homeParent,homeNext,savedSnapshot,savedMedia,
      comments:{artifactComments:message.step.artifactComments||[],fileDiffComments:message.step.fileDiffComments||[],fileComments:message.step.fileComments||[]},
      label,cancelLabel
    });
  }
  function resumeEdit(element){
    if(pendingEdit||!element)return null;
    const message=userMessage(element);
    if(!message)return null;
    const suspended=suspendedEdits.get(message.cascadeId);
    if(!suspended||HU(message.metadata)!==suspended.stepIndex)return null;
    const list=providers(element);
    const chatCtx=list.find(p=>p.value?.stepHandler?.revertToIndex)?.value;
    const ibCtx=list.find(p=>p.value?.inputBoxRef&&typeof p.value?.getLexicalEditor==='function')?.value;
    const optCtx=list.find(p=>typeof p.value?.applyOptimisticRevert==='function')?.value;
    const box=ibCtx?.inputBoxRef?.current||chatCtx?.inputBoxRef?.current;
    const editor=box?.lexicalRef?.current||ibCtx?.getLexicalEditor?.();
    const view=element.closest?.('[data-testid="conversation-view"]');
    const inputBox=view?.querySelector?.('[data-testid="agent-input-box"]')||box?.getInputCardElement?.()?.closest?.('[data-testid="agent-input-box"]')||null;
    const homeParent=inputBox?.parentElement||null;
    const homeNext=inputBox?.nextSibling||null;
    if(!chatCtx?.stepHandler?.revertToIndex||!box||!editor||!inputBox||!homeParent)return null;
    suspendedEdits.delete(message.cascadeId);
    applyEditorSnapshot(editor,suspended.editSnapshot);
    try{box.setMediaAttachments?.(suspended.editMedia||[]);}catch{}
    return mountInlineEdit({
      element,cascadeId:suspended.cascadeId,stepIndex:suspended.stepIndex,messageItems:message.step.items||[],chatCtx,optCtx,box,editor,inputBox,homeParent,homeNext,
      savedSnapshot:suspended.savedSnapshot,savedMedia:suspended.savedMedia,comments:suspended.comments,
      label:suspended.label,cancelLabel:suspended.cancelLabel
    });
  }
  const validCascadeId = id => typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(id);
  async function unarchiveConversations(ids) {
    const list = [...new Set((Array.isArray(ids) ? ids : [ids]).map(v => String(v || '').trim()).filter(validCascadeId))];
    if (!list.length) return { ok: true, count: 0, ids: [] };
    const snap = btwSubtreeEnabled ? btwTreeSnapshot() : { parentByChild: {} };
    const btwIds = list.filter(id => btwArchivedSet.has(id) || Boolean(snap.parentByChild?.[id]));
    const mainIds = list.filter(id => !btwIds.includes(id));
    for (const sqId of btwIds) {
      await archiveBtwConversation(sqId, false);
      await Promise.resolve(btwPersistenceHooks?.onArchiveAside?.(sqId, false)).catch(() => {});
    }
    if (!mainIds.length) return { ok: true, count: list.length, ids: list };
    await updateConversationAnnotations(mainIds, { archived: false });
    return { ok: true, count: list.length, ids: list };
  }
  async function updateConversationAnnotations(ids, patch) {
    if (!ids.length || !ids.every(validCascadeId)) throw new Error('会话 ID 无效');
    const svc = service();
    if (typeof svc.updateConversationAnnotations !== 'function') throw new Error('当前客户端不支持更新会话');
    const st = store();
    const requestId = `agy-annotation-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    st?.dispatch?.({ type: 'trajectorySummaries/applyOptimisticAnnotationBatch', payload: { cascadeIds: ids, annotations: patch, requestId } });
    const annotations = typeof YF === 'object' && YF?.ConversationAnnotationsSchema && typeof Wb === 'function'
      ? Wb(YF.ConversationAnnotationsSchema, patch)
      : patch;
    try {
      await svc.updateConversationAnnotations(ids, annotations, true);
      st?.dispatch?.({ type: 'trajectorySummaries/settleOptimisticAnnotationBatch', payload: { cascadeIds: ids, requestId } });
      if (typeof setTimeout === 'function') {
        setTimeout(() => { st?.dispatch?.({ type: 'trajectorySummaries/dropOptimisticAnnotationBatch', payload: { cascadeIds: ids, requestId } }); }, 3000);
      }
    } catch (error) {
      st?.dispatch?.({ type: 'trajectorySummaries/dropOptimisticAnnotationBatch', payload: { cascadeIds: ids, requestId } });
      throw error;
    }
  }
  async function deleteConversations(ids, { onProgress } = {}) {
    const list = [...new Set((Array.isArray(ids) ? ids : [ids]).map(v => String(v || '').trim()).filter(validCascadeId))];
    if (!list.length) return { ok: true, deletedCount: 0, deletedIds: [], failed: [] };
    const st = store();
    const deletedIds = [];
    const failed = [];
    const isNotFound = err => err?.code === 5 || /not[\s_-]*found/i.test(String(err?.message || err || ''));
    const snap = btwSubtreeEnabled ? btwTreeSnapshot() : { parentByChild: {} };
    for (let i = 0; i < list.length; i++) {
      const id = list[i];
      const parentId = snap.parentByChild?.[id] || btwDiskMeta[id]?.parentId || '';
      if (parentId || btwArchivedSet.has(id)) {
        try {
          await deleteBtwConversation(id, parentId);
          await Promise.resolve(btwPersistenceHooks?.onDeleteAside?.(id, parentId)).catch(() => {});
          deletedIds.push(id);
        } catch (error) {
          failed.push({ id, message: String(error?.message || error || '') });
        }
        try { onProgress?.({ completed: i + 1, total: list.length, id }); } catch {}
        continue;
      }
      const svc = service();
      if (typeof svc.deleteCascadeTrajectory !== 'function' && typeof svc.deleteSummary !== 'function') {
        throw new Error('当前客户端不支持删除会话');
      }
      const prevSummary = st?.getState?.()?.trajectorySummaries?.summaries?.[id];
      st?.dispatch?.({ type: 'trajectorySummaries/applyOptimisticDelete', payload: { cascadeId: id } });
      try {
        if (typeof svc.deleteCascadeTrajectory === 'function') {
          try {
            await svc.deleteCascadeTrajectory(id);
          } catch (err) {
            if (isNotFound(err) && typeof svc.deleteSummary === 'function') {
              await svc.deleteSummary({ cascadeId: id }).catch(() => {});
            } else if (!isNotFound(err)) {
              throw err;
            }
          }
        } else {
          await svc.deleteSummary({ cascadeId: id });
        }
        deletedIds.push(id);
      } catch (error) {
        if (prevSummary) st?.dispatch?.({ type: 'trajectorySummaries/rollbackDelete', payload: { cascadeId: id, summary: prevSummary } });
        failed.push({ id, message: String(error?.message || error || '') });
      }
      try { onProgress?.({ completed: i + 1, total: list.length, id }); } catch {}
    }
    if (!deletedIds.length && failed.length) throw new Error(failed[0].message || '删除会话失败');
    return { ok: failed.length === 0, deletedCount: deletedIds.length, deletedIds, failed };
  }
  const customSidePanelEntries = new Map();
  function featureRegistry() {
    return providers(pageSource()).find(p => p.value?.getCache instanceof Map && typeof p.value?.get === 'function')?.value || null;
  }
  function refreshAuxSidePanel() {
    try {
      const target = typeof document !== 'undefined'
        ? (document.querySelector('[data-testid="side-panel-new-tab-view"]') || document.querySelector('[data-side-panel-strip]'))
        : null;
      for (let node = fiber(target); node; node = node.return) {
        if (typeof node.type !== 'function') continue;
        for (let h = node.memoizedState; h && typeof h === 'object'; h = h.next) {
          if (typeof h.memoizedState === 'number' && typeof h.queue?.dispatch === 'function') {
            const cur = h.memoizedState;
            h.queue.dispatch(cur + 1);
            setTimeout(() => { try { h.queue.dispatch(cur); } catch {} }, 0);
            return;
          }
        }
      }
    } catch { /* Best effort refresh. */ }
  }
  function setCustomSidePanel(key, descriptor, skipIfPresent = false) {
    if (!key) return false;
    const feat = featureRegistry();
    if (!feat) {
      if (!descriptor) customSidePanelEntries.delete(key);
      return false;
    }
    const current = feat.get('customSidePanels');
    if (!(current instanceof Map)) return false;
    if (descriptor && skipIfPresent && current.has(key)) return true;
    const entries = [...current.entries()].filter(([k]) => k !== key);
    if (descriptor) {
      entries.push([key, descriptor]);
      customSidePanelEntries.set(key, descriptor);
    } else {
      if (!current.has(key) && !customSidePanelEntries.has(key)) return true;
      customSidePanelEntries.delete(key);
    }
    feat.getCache.set('customSidePanels', new Map(entries));
    refreshAuxSidePanel();
    return true;
  }
  function clearCustomSidePanels() {
    if (!customSidePanelEntries.size) return;
    const feat = featureRegistry();
    const current = feat?.get?.('customSidePanels');
    if (feat && current instanceof Map) {
      const entries = [...current.entries()].filter(([k]) => !customSidePanelEntries.has(k));
      feat.getCache.set('customSidePanels', new Map(entries));
      refreshAuxSidePanel();
    }
    customSidePanelEntries.clear();
  }
  function openMaxSidecarPane() {
    if (typeof document === 'undefined') return false;
    const slotSel = ':is([data-testid="sidecar-iframe-slot"]:is([data-sidecar-id="agy-max/inspector"],[data-sidecar-id="inspector"]),[data-agy-max-aux-host])[data-visible="true"]';
    if (document.querySelector(slotSel)) return true;
    const item = document.querySelector('[data-testid="plugins-submenu-item"][data-sidecar-id="agy-max/inspector"],[data-testid="plugins-submenu-item"][data-sidecar-id="inspector"]');
    if (item) { item.click?.(); return true; }
    const cid = activeRouteCascadeId();
    const st = store();
    const feat = featureRegistry();
    const ext = feat?.get?.('extensibility');
    if (!cid || !st) return false;
    const isMax = item => item?.sidecarId === 'agy-max/inspector' || item?.sidecarId === 'inspector';
    try {
      const snapshot = ext?.provider?.getState?.();
      const sidecar = Array.isArray(snapshot) ? snapshot.find(isMax) : null;
      const view = sidecar?.config?.uiConfig?.views?.find(v => v.entrypoint === 1); // Native AUX_PANE entry point.
      const path = view?.path || '/';
      const legacyViews = snapshot?.views || ext?.getViews?.();
      const legacyView = Array.isArray(legacyViews) ? legacyViews.find(isMax) : null;
      const sidecarView = view && sidecar.baseUrl
        ? { sidecarId: sidecar.sidecarId, path, url: ext.resolveSidecarUrl?.(sidecar.baseUrl, path), title: view.title }
        : legacyView;
      if (!sidecarView?.url) return false;
      const panelScope = { kind: 'cascadeId', cascadeId: cid };
      const { sidecarId, url, title = 'Antigravity Max' } = sidecarView;
      const viewPath = sidecarView.path || '/';
      const content = { type: 'sidecarView', sidecarView: { sidecarId, path: viewPath, url, title } };
      const tabId = `sidecar__${sidecarId}__${viewPath}`;
      const redesigned = feat?.get?.('auxPaneComponent')?.redesignEnabled === true;
      const state = st.getState();
      const slice = redesigned && state?.sidePanelV2 ? 'sidePanelV2' : redesigned && state?.auxPane ? 'auxPane' : 'sidePanel';
      st.dispatch({ type: `${slice}/setContent`, payload: { panelScope, content, tabId, keepOpen: true } });
      const openAction = slice === 'auxPane' ? 'auxPane/setOpen' : 'sidePanel/setSidePanelOpen';
      st.dispatch({ type: openAction, payload: { panelScope, isOpen: true } });
      return true;
    } catch {}
    return false;
  }
  function recentWorkspaces() {
    const s=store()?.getState?.();
    const summaries=s?.trajectorySummaries?.summaries;
    if(!summaries||typeof summaries!=='object')return [];
    const byUri=new Map();
    for(const summary of Object.values(summaries)){
      if(!summary)continue;
      const uri=extractWorkspaceUriFromSummary(summary);
      if(!uri)continue;
      const meta=summary.trajectoryMetadata||{};
      const modifiedSec=Number(summary.lastModifiedTime?.seconds||meta.createdAt?.seconds||summary.createdTime?.seconds||0);
      const updatedAtMs=modifiedSec>0?modifiedSec*1000:0;
      const key=uri.replace(/^file:\/\/\/[A-Z]:/i,drive=>drive.toLowerCase());
      const prev=byUri.get(key);
      if(!prev||updatedAtMs>prev.updatedAtMs){
        byUri.set(key,{uri,name:workspaceNameFromUri(uri)||uri,updatedAtMs});
      }
    }
    return [...byUri.values()].sort((a,b)=>(b.updatedAtMs-a.updatedAtMs)||a.name.localeCompare(b.name)).slice(0,20);
  }
  function sidebarProjects() {
    const list=store()?.getState?.()?.sidebarProjects?.projects;
    return Array.isArray(list)?list:[];
  }
  function isSidecarInternalProject(id,name,folderUri,projObj=null,sidecarIds=null) {
    if(projObj?.sidecar)return true;
    const uri=String(folderUri||'').toLowerCase();
    if(uri.includes('/sidecar_data/')||uri.includes('\\sidecar_data\\'))return true;
    const cleanName=String(name||'').trim();
    if(sidecarIds&&sidecarIds.has(id))return true;
    if(cleanName&&/^[a-z0-9_.-]+\/(?:inspector|swarm_board)$/i.test(cleanName))return true;
    return false;
  }
  function movableProjects(includeProjectId='') {
    const sidecarIds=new Set();
    try{
      const ext=featureRegistry()?.get?.('extensibility');
      const rawSidecars=ext?.provider?.getState?.()?.sidecars||ext?.getSidecars?.()||[];
      for(const sc of Array.isArray(rawSidecars)?rawSidecars:[]){
        const pid=sc?.userConfig?.projectId||sc?.projectId;
        if(typeof pid==='string'&&pid)sidecarIds.add(pid);
      }
    }catch{}
    const byId=new Map();
    for(const item of sidebarProjects()){
      const id=String(item?.id||'').trim();
      if(!id||id==='outside-of-project'||id==='standalone')continue;
      const folderUri=Array.isArray(item?.folderUris)?item.folderUris[0]||'':(item?.folderUri||'');
      const name=String(item?.name||item?.label||workspaceNameFromUri(folderUri)||id).trim();
      if(id!==includeProjectId&&isSidecarInternalProject(id,name,folderUri,item,sidecarIds))continue;
      const kind=String(folderUri).includes('/ssh-projects/')?'ssh':'folder';
      byId.set(id,{id,name,archived:false,folderUri,kind});
    }
    const pms=providers(pageSource()).find(p=>p.value?.core?.projectManagementService)?.value?.core?.projectManagementService;
    const pStates=pms?.projectsStateProvider?.getState?.();
    if(Array.isArray(pStates)){
      for(const entry of pStates){
        const proj=entry?.project||entry;
        const id=String(proj?.id||'').trim();
        if(!id||id==='outside-of-project'||id==='standalone'||entry?.isPlaceholder||proj?.coordinator)continue;
        const prev=byId.get(id);
        const name=String(proj?.name||prev?.name||id).trim();
        const folderUri=prev?.folderUri||'';
        if(id!==includeProjectId&&isSidecarInternalProject(id,name,folderUri,proj,sidecarIds)){
          byId.delete(id);
          continue;
        }
        const archived=Boolean(proj?.archived);
        if(archived&&id!==includeProjectId){
          byId.delete(id);
          continue;
        }
        const kind=proj?.backendType===2||proj?.backendType===3?'cloud':(prev?.kind||'folder');
        byId.set(id,{id,name,archived,folderUri,kind});
      }
    }
    return [...byId.values()];
  }
  function conversationProjectId(cascadeId='') {
    if(!cascadeId)return 'outside-of-project';
    const summary=store()?.getState?.()?.trajectorySummaries?.summaries?.[cascadeId];
    return normalizeProjectTarget(summary?.trajectoryMetadata?.projectId||summary?.projectId||'');
  }
  function isMovableConversation(cascadeId='') {
    if(!validCascadeId(cascadeId))return false;
    const summary=store()?.getState?.()?.trajectorySummaries?.summaries?.[cascadeId];
    if(!summary||summary.annotations?.archived||summary.annotations?.coordinator)return false;
    const meta=summary.trajectoryMetadata||{};
    if(meta.parentConversationId||summary.parentConversationId||Number(meta.nestingDepth||summary.nestingDepth||0)>0||meta.isBattleModeFork)return false;
    if(summary.trajectoryType===22&&!btwDetachedSet.has(cascadeId))return false;
    if(btwSubtreeEnabled&&btwTreeSnapshot().parentByChild[cascadeId])return false;
    return true;
  }
  function applySingleProjectMove(cascadeId,targetProjectId,{silentRefresh=false}={}) {
    if(syncingProjectMoves||!validCascadeId(cascadeId))return false;
    const st=store();
    const summary=st?.getState?.()?.trajectorySummaries?.summaries?.[cascadeId];
    if(!st?.dispatch||!summary)return false;
    const normalized=normalizeProjectTarget(targetProjectId);
    const cur=normalizeProjectTarget(summary.trajectoryMetadata?.projectId||summary.projectId||'');
    const prevReq=activeProjectMoveRequests.get(cascadeId);
    if(cur===normalized&&prevReq?.projectId===normalized)return false;
    const requestId=`agy-proj-move-${cascadeId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,6)}`;
    // Record BEFORE st.dispatch because Redux notifies subscribers synchronously inside dispatch()!
    activeProjectMoveRequests.set(cascadeId,{requestId,projectId:normalized});
    syncingProjectMoves=true;
    try{
      if(prevReq?.requestId){
        try{st.dispatch({type:'trajectorySummaries/dropOptimisticAnnotationBatch',payload:{cascadeIds:[cascadeId],requestId:prevReq.requestId}});}catch{}
      }
      st.dispatch({type:'trajectorySummaries/applyOptimisticAnnotationBatch',payload:{cascadeIds:[cascadeId],annotations:{projectId:normalized},requestId}});
      st.dispatch({type:'trajectorySummaries/settleOptimisticAnnotationBatch',payload:{cascadeIds:[cascadeId],requestId}});
    }catch{
      if(prevReq)activeProjectMoveRequests.set(cascadeId,prevReq);
      else activeProjectMoveRequests.delete(cascadeId);
      return false;
    }finally{
      syncingProjectMoves=false;
    }
    const childIds=btwSubtreeEnabled?btwTreeSnapshot().childrenByParent[cascadeId]:null;
    if(Array.isArray(childIds)&&childIds.length){
      for(const sqId of childIds)syncedBtwSummarySig.delete(sqId);
      hydrateBtwSummaries();
    }
    if(!silentRefresh)refreshSidebarList();
    return true;
  }
  function applyProjectOverrides(overrides) {
    if(!overrides||typeof overrides!=='object')return 0;
    let changed=0;
    for(const [cid,pid] of Object.entries(overrides)){
      if(applySingleProjectMove(cid,pid,{silentRefresh:true}))changed++;
    }
    if(changed>0)refreshSidebarList();
    return changed;
  }
  async function detachBtwConversation(sqId,parentId='') {
    if(!validCascadeId(sqId))throw new Error('无效的侧边对话 ID');
    const st=store();
    const summaries=st?.getState?.()?.trajectorySummaries?.summaries||{};
    const snap=btwTreeSnapshot();
    const ownerId=parentId||snap.parentByChild[sqId]||'';
    const title=String(summaries[sqId]?.annotations?.title||snap.titlesByChild[sqId]||summaries[sqId]?.summary||'').trim();
    const svc=service();
    const forked=await svc.forkConversation({sourceCascadeId:sqId,forkAtStepIndex:-1,targetForkWorkspace:1});
    const newConversationId=forked?.newCascadeId;
    if(!validCascadeId(newConversationId)||newConversationId===sqId)throw new Error('未能创建独立会话');
    try{
      if(title&&typeof svc.updateConversationAnnotations==='function'){
        const ann=typeof YF==='object'&&YF?.ConversationAnnotationsSchema&&typeof Wb==='function'
          ?Wb(YF.ConversationAnnotationsSchema,{title})
          :{title};
        await svc.updateConversationAnnotations([newConversationId],ann,true);
      }
    }catch{}
    try{await svc.deleteCascadeTrajectory?.(sqId);}catch{}
    if(ownerId&&st?.dispatch){
      const rmReq=`agy-detach-sq-${Date.now().toString(36)}`;
      st.dispatch({type:'trajectorySummaries/applyOptimisticAnnotationBatch',payload:{cascadeIds:[ownerId],annotations:{removeSideQuestionCascadeId:sqId},requestId:rmReq}});
      st.dispatch({type:'trajectorySummaries/settleOptimisticAnnotationBatch',payload:{cascadeIds:[ownerId],requestId:rmReq}});
      try{
        const svc=service();
        const curIds=summaries[ownerId]?.annotations?.sideQuestionCascadeIds;
        if(Array.isArray(curIds)&&typeof svc?.updateConversationAnnotations==='function'){
          const remaining=curIds.filter(x=>x!==sqId);
          const ann=typeof YF==='object'&&YF?.ConversationAnnotationsSchema&&typeof Wb==='function'
            ?Wb(YF.ConversationAnnotationsSchema,{sideQuestionCascadeIds:remaining})
            :{sideQuestionCascadeIds:remaining};
          await svc.updateConversationAnnotations([ownerId],ann,true).catch(()=>{});
        }
      }catch{}
    }
    btwDetachedSet.add(sqId);
    refreshSidebarList();
    return {ok:true,newConversationId};
  }
  function projectIdFromElement(element) {
    for(let node=fiber(element);node;node=node.return){
      if(typeof node.memoizedProps?.projectId==='string'&&node.memoizedProps.projectId)return node.memoizedProps.projectId;
    }
    return '';
  }
  async function createNativeProject({id,name,folderUri,navigate=true}={}) {
    const core=providers(pageSource()).find(p=>p.value?.core?.projectManagementService)?.value?.core;
    const pms=core?.projectManagementService;
    if(!pms||typeof pms.createProject!=='function')throw new Error('当前 Antigravity 客户端暂不支持原生项目创建接口');
    const nb=globalThis.__agyNativeBindings||{};
    const resSchema=nb.projectResourceSchema;
    const projSchema=nb.projectSchema;
    const factory=nb.createProjectFactory;
    const resProto=typeof Wb==='function'&&resSchema
      ?Wb(resSchema,{type:{case:'folderUri',value:folderUri}})
      :{type:{case:'folderUri',value:folderUri}};
    const projProto=typeof factory==='function'
      ?factory(name,id,[resProto],false)
      :(typeof Wb==='function'&&projSchema
        ?Wb(projSchema,{id,name,projectResources:{resources:[resProto]},isWorkspaceOnly:false})
        :{id,name,projectResources:{resources:[resProto]},isWorkspaceOnly:false});
    await pms.createProject(projProto);
    try{core.storageService?.store?.('lastCreatedProjectId',id);}catch{}
    if(navigate!==false){
      try{
        const r=router();
        if(typeof r?.navigate==='function')await r.navigate({to:'/',search:{project:id}});
      }catch{}
    }
    return {ok:true,projectId:id};
  }
  // Conversation operations for plugins that act on conversations other than the visible one.
  const folderKey=uri=>String(uri||'').trim().replace(/[\\/]+$/,'').replace(/^file:\/\/\/[A-Z]:/i,drive=>drive.toLowerCase());
  function resolveModelId(requested='') {
    const raw=String(requested||'').trim();
    if(!raw||raw.toLowerCase()==='auto')return '';
    const models=capabilities()?.models||[];
    const lower=raw.toLowerCase();
    const exact=models.find(m=>String(m?.modelId||'').toLowerCase()===lower||String(m?.label||'').toLowerCase()===lower);
    if(exact)return String(exact.modelId||exact.label);
    const partial=models.find(m=>String(m?.modelId||'').toLowerCase().includes(lower)||String(m?.label||'').toLowerCase().includes(lower));
    return partial?String(partial.modelId||partial.label):raw;
  }
  function listConversations() {
    const activeId=activeRouteCascadeId();
    const focused=typeof document==='undefined'?true:(document.hasFocus?.()!==false);
    const dir=conversationDirectory(activeId,focused);
    const summaries=store()?.getState?.()?.trajectorySummaries?.summaries||{};
    const cap=capabilities();
    const conversations=[];
    const counts={total:0,running:0,waiting:0,unread:0,idle:0,failed:0};
    for(const rec of Object.values(dir.byId||{})){
      if(!rec||rec.archived)continue;
      const summary=summaries?.[rec.id]||null;
      const exec=executionState(rec.id);
      const waiting=Boolean(exec?.live?.waiting||(exec?.waitingStepsCount||0)>0||(Array.isArray(summary?.waitingSteps)&&summary.waitingSteps.length>0));
      const errorText=String(exec?.live?.errorText||exec?.live?.genError||'').trim();
      const failed=Boolean(errorText||summary?.status===5||summary?.hasError);
      const running=Boolean(rec.running||exec?.notFullyIdle||exec?.live?.inFlightStep);
      const unread=Boolean(rec.unread);
      const idle=Boolean(!running&&!waiting&&!failed);
      const status=waiting?'waiting':failed?'failed':running?'running':unread?'unread':'idle';
      counts.total++;
      if(running)counts.running++;
      if(waiting)counts.waiting++;
      if(unread)counts.unread++;
      if(failed)counts.failed++;
      if(idle)counts.idle++;
      conversations.push({
        id:rec.id,cascadeId:rec.id,title:rec.title||rec.id.slice(0,8),projectId:rec.projectId||'',projectName:rec.projectName||'',
        workspaceUri:rec.workspaceUri||'',status,running,waiting,unread,failed,idle,viewing:Boolean(rec.viewing),
        updatedAtMs:Number(rec.updatedAtMs)||0,...(errorText?{error:errorText}:{})
      });
    }
    conversations.sort((a,b)=>(b.updatedAtMs-a.updatedAtMs)||a.id.localeCompare(b.id));
    const projectMap=new Map();
    for(const proj of movableProjects())projectMap.set(proj.id,{id:proj.id,name:proj.name,folderUri:proj.folderUri||'',kind:proj.kind||'folder'});
    for(const proj of dir.projects||[]){
      if(proj.projectId&&!projectMap.has(proj.projectId))projectMap.set(proj.projectId,{id:proj.projectId,name:proj.label||proj.projectId,folderUri:'',kind:'folder'});
    }
    return {ok:true,activeCascadeId:activeId||'',conversations:conversations.slice(0,200),projects:[...projectMap.values()],counts,email:cap.email||'',currentModel:cap.model||'',models:cap.models||[]};
  }
  async function createProjectForFolder({id='',name='',folderUri='',navigate=false}={}) {
    const cleanUri=String(folderUri||'').trim();
    const targetKey=folderKey(cleanUri);
    const existing=movableProjects(id||'').find(p=>(id&&p.id===id)||(targetKey&&folderKey(p.folderUri)===targetKey));
    if(existing)return {ok:true,projectId:existing.id,name:existing.name,folderUri:existing.folderUri||cleanUri,reused:true};
    const projId=String(id||'').trim()||(typeof crypto!=='undefined'&&typeof crypto.randomUUID==='function'?crypto.randomUUID():`proj-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,8)}`);
    const projName=String(name||'').trim()||workspaceNameFromUri(cleanUri)||projId;
    await createNativeProject({id:projId,name:projName,folderUri:cleanUri,navigate:Boolean(navigate)});
    return {ok:true,projectId:projId,name:projName,folderUri:cleanUri,reused:false};
  }
  async function sendUserMessage(cascadeId,text) {
    if(!validCascadeId(cascadeId))return {ok:false,cascadeId:String(cascadeId||''),error:'无效的会话 ID'};
    const prompt=String(text||'').trim();
    if(!prompt)return {ok:false,cascadeId,error:'消息内容不能为空'};
    const ok=await sendPlainUserMessage(cascadeId,prompt,{allowComposerFallback:true,preferService:true});
    return {ok:Boolean(ok),cascadeId};
  }
  async function cancelConversation(cascadeId) {
    if(!validCascadeId(cascadeId))return {ok:false,cascadeId:String(cascadeId||''),error:'无效的会话 ID'};
    return {ok:Boolean(await cancelInvocation(cascadeId)),cascadeId};
  }
  let cachedProjectEnvConfigSchema=null;
  function resolveProjectEnvConfigSchema(){
    if(cachedProjectEnvConfigSchema)return cachedProjectEnvConfigSchema;
    try{
      const b=globalThis.__agyNativeBindings||{};
      if(b.I?.ProjectEnvironmentConfigSchema){
        cachedProjectEnvConfigSchema=b.I.ProjectEnvironmentConfigSchema;
        return cachedProjectEnvConfigSchema;
      }
      const keys=Object.getOwnPropertyNames(globalThis);
      for(let i=0;i<keys.length;i++){
        const k=keys[i];
        if(k==='window'||k==='self'||k==='top'||k==='parent'||k==='frames'||k==='globalThis')continue;
        let v;
        try{v=globalThis[k];}catch{continue;}
        if(!v||typeof v!=='object')continue;
        try{
          if(v.typeName==='exa.language_server_pb.ProjectEnvironmentConfig'&&Array.isArray(v.fields)){
            cachedProjectEnvConfigSchema=v;
            return v;
          }
          if(v.ProjectEnvironmentConfigSchema?.typeName==='exa.language_server_pb.ProjectEnvironmentConfig'){
            cachedProjectEnvConfigSchema=v.ProjectEnvironmentConfigSchema;
            return v.ProjectEnvironmentConfigSchema;
          }
        }catch{}
      }
    }catch{}
    return null;
  }
  async function createConversation({projectId='',folderUri='',title='',model='',prompt=''}={}) {
    let svc=sendService;
    try{svc ||= service();}catch{}
    const coreConv=providers(pageSource()).find(p=>p.value?.core?.conversationService)?.value?.core?.conversationService||null;
    const rawProjectId=String(projectId||'').trim();
    let cleanProjectId=(rawProjectId==='outside-of-project'||rawProjectId==='standalone')?'':rawProjectId;
    let wsUri=String(folderUri||'').trim();
    const projectList=movableProjects(cleanProjectId||'');
    if(!cleanProjectId&&wsUri){
      const wantKey=folderKey(wsUri);
      const byFolder=projectList.find(p=>p.folderUri&&folderKey(p.folderUri)===wantKey);
      if(byFolder?.id)cleanProjectId=byFolder.id;
    }
    if(!wsUri&&cleanProjectId){
      const match=projectList.find(p=>p.id===cleanProjectId);
      if(match?.folderUri)wsUri=match.folderUri;
    }
    const resolvedModel=resolveModelId(model);
    const cleanTitle=String(title||'').trim();
    const cleanPrompt=String(prompt||'').trim();
    const candidateId=typeof crypto!=='undefined'&&typeof crypto.randomUUID==='function'
      ?crypto.randomUUID()
      :`conv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,10)}`;
    const scope={...(cleanProjectId?{projectId:cleanProjectId}:{}),...(wsUri?{workspaceUris:[wsUri]}:{})};
    let cascadeId='';
    if(typeof coreConv?.createConversation==='function'){
      const res=await coreConv.createConversation({...scope,...(cleanTitle?{title:cleanTitle}:{}),...(resolvedModel?{model:resolvedModel}:{})});
      cascadeId=String(res?.conversation?.id||res?.cascadeId||res?.conversationId||res?.id||'').trim();
    }else if(typeof coreConv?.startConversation==='function'){
      const res=await coreConv.startConversation({...scope,...(resolvedModel?{model:resolvedModel}:{})});
      cascadeId=String(res?.conversation?.id||res?.cascadeId||res?.conversationId||res?.id||'').trim();
    }else if(typeof svc?.startCascade==='function'){
      const baseReq={
        cascadeId:candidateId,
        source:1,
        ...(latestRequestTemplate?.metadata?{metadata:latestRequestTemplate.metadata}:{})
      };
      let res=null;
      if(cleanProjectId){
        const pecInit={projectId:cleanProjectId,target:{case:'defaultProjectEnvironment',value:{}}};
        const pecSchema=resolveProjectEnvConfigSchema();
        const projectEnvConfig=pecSchema&&typeof Wb==='function'?Wb(pecSchema,pecInit):pecInit;
        try{
          res=await svc.startCascade({...baseReq,projectEnvConfig,workspaceUris:[]});
        }catch{
          res=await svc.startCascade({...baseReq,...(wsUri?{workspaceUris:[wsUri]}:{})});
        }
        const envUri=Array.isArray(res?.projectEnvInfo?.workspaceUris)?String(res.projectEnvInfo.workspaceUris[0]||''):'';
        if(envUri&&!wsUri)wsUri=envUri;
      }else{
        res=await svc.startCascade({...baseReq,...(wsUri?{workspaceUris:[wsUri]}:{})});
      }
      cascadeId=String(res?.cascadeId||res?.id||candidateId).trim();
    }else{
      throw new Error('当前 Antigravity 客户端暂不支持后台创建会话');
    }
    if(!validCascadeId(cascadeId))throw new Error('创建会话失败：未返回有效会话 ID');
    if((cleanTitle||cleanProjectId)&&typeof svc?.updateConversationAnnotations==='function'){
      try{await updateConversationAnnotations([cascadeId],{...(cleanTitle?{title:cleanTitle}:{}),...(cleanProjectId?{projectId:cleanProjectId}:{})});}catch{}
    }
    if(cleanProjectId){try{applySingleProjectMove(cascadeId,cleanProjectId,{silentRefresh:true});}catch{}}
    const sent=cleanPrompt?Boolean((await sendUserMessage(cascadeId,cleanPrompt))?.ok):false;
    return {ok:true,cascadeId,projectId:cleanProjectId,folderUri:wsUri,title:cleanTitle,model:resolvedModel,sent};
  }
  async function readTrajectory(cascadeId,limit=20) {
    if(!validCascadeId(cascadeId))throw new Error('会话 ID 无效');
    let svc=sendService;
    try{svc ||= service();}catch{}
    if(typeof svc?.getCascadeTrajectory!=='function')throw new Error('当前 Antigravity 客户端暂不支持读取会话轨迹');
    const maxItems=Math.max(1,Math.min(200,Number(limit)||20));
    const data=await svc.getCascadeTrajectory({cascadeId});
    const steps=Array.isArray(data?.trajectory?.steps)?data.trajectory.steps:[];
    const messages=[];
    for(let i=0;i<steps.length;i++){
      const item=steps[i];
      const stepCase=String(item?.step?.case||'');
      const val=item?.step?.value||{};
      const stepIndex=typeof HU==='function'?Number(HU(item?.metadata)):(Number.isInteger(item?.metadata?.index)?item.metadata.index:i);
      if(stepCase==='userInput'){
        const text=extractItemsPlainText(val?.items);
        if(text)messages.push({role:'user',stepIndex,text});
      }else if(stepCase==='plannerResponse'){
        const text=String(val?.modifiedResponse||val?.response||'').trim();
        if(text)messages.push({role:'assistant',stepIndex,text,toolCalls:Array.isArray(val?.toolCalls)?val.toolCalls.length:0});
      }else if(stepCase==='notifyUser'){
        const text=String(val?.message||'').trim();
        if(text)messages.push({role:'assistant',stepIndex,text,notifyUser:true});
      }else if(stepCase==='errorMessage'){
        const errObj=val?.error||val||{};
        const text=String(errObj?.userErrorMessage||errObj?.shortError||errObj?.message||'').trim();
        if(text)messages.push({role:'error',stepIndex,text});
      }
    }
    const exec=executionState(cascadeId);
    const reply=latestTurnReplyFromSteps(steps);
    return {ok:true,cascadeId,totalSteps:steps.length,running:Boolean(exec?.notFullyIdle||exec?.live?.inFlightStep),waiting:Boolean(exec?.live?.waiting),finalReply:reply.finalReply,terminalReply:reply.terminalReply,messages:messages.slice(-maxItems)};
  }
  const conversations=Object.freeze({list:listConversations,createProject:createProjectForFolder,create:createConversation,send:sendUserMessage,cancel:cancelConversation,readTrajectory});
  // --- Mobile Link native primitives (BaoCode mobile bridge) ---
  const MOBILE_MAX_OUTPUT_CHARS=65536;
  const MOBILE_STEP_STATUS_NAMES={0:'unspecified',1:'pending',2:'running',3:'done',5:'cleared',6:'canceled',7:'error',8:'generating',9:'waiting',11:'queued',12:'interrupted'};
  const MOBILE_PERMISSION_PRESETS=[
    {id:'default',label:'Ask for approval',enumValue:2,description:'Ask before running commands or editing outside workspace'},
    {id:'auto',label:'Approve for me',enumValue:6,description:'Automatically decide if commands run'},
    {id:'bypassPermissions',label:'Full access',enumValue:3,caution:true,description:'Run all commands without restrictions'}
  ];
  const MOBILE_PERMISSION_ENUM_TO_ID={1:'default',2:'default',3:'bypassPermissions',4:'auto',6:'auto'};
  const MOBILE_PERMISSION_ID_TO_ENUM={
    use_global:0,global:0,unspecified:0,
    default:2,request_review:2,review:2,ask:2,ask_for_approval:2,
    auto:6,acceptedits:6,accept_edits:6,vetted:6,
    bypasspermissions:3,bypass_permissions:3,full_access:3,fullaccess:3,turbo:3,always:3,dontask:3,dont_ask:3
  };
  const MOBILE_SCOPE_ENUM_TO_ID={1:'once',2:'conversation',3:'workspace',4:'global',5:'project'};
  const MOBILE_STYLE_REMINDER='The user is chatting from a phone. Reply concisely in plain prose when appropriate, and avoid oversized tables or walls of text.';
  let cachedGlobalPermissionPreset='';
  let cachedGlobalPermissionFetchedAt=0;
  let globalPermissionFetchInFlight=null;
  function protoNum(v,fallback=0){
    if(typeof v==='bigint'){const n=Number(v);return Number.isFinite(n)?n:fallback;}
    const n=Number(v);
    return Number.isFinite(n)?n:fallback;
  }
  function protoTimestampMs(ts){
    if(!ts||typeof ts!=='object')return 0;
    const sec=protoNum(ts.seconds,0);
    if(sec<=0)return 0;
    const nanos=protoNum(ts.nanos,0);
    return sec*1000+Math.floor(nanos/1e6);
  }
  function protoDurationSec(dur){
    if(!dur||typeof dur!=='object')return 0;
    const sec=protoNum(dur.seconds,0)+protoNum(dur.nanos,0)/1e9;
    return sec>0?Math.round(sec*100)/100:0;
  }
  function clipMobileText(text,max=MOBILE_MAX_OUTPUT_CHARS){
    const s=String(text??'');
    return s.length>max?s.slice(0,max):s;
  }
  function fileUriToLocalPath(uri=''){
    const raw=String(uri||'').trim();
    if(!raw)return '';
    if(!/^file:\/\//i.test(raw))return raw;
    try{
      let path=decodeURIComponent(raw.replace(/^file:\/\//i,'').split('#')[0].split('?')[0]);
      if(/^\/[A-Za-z]:[\\/]/.test(path))path=path.slice(1);
      return path;
    }catch{
      return raw.replace(/^file:\/\//i,'');
    }
  }
  function localPathToFileUri(pathStr=''){
    const raw=String(pathStr||'').trim();
    if(!raw)return '';
    if(/^file:\/\//i.test(raw))return raw;
    const norm=raw.replace(/\\/g,'/');
    const prefixed=norm.startsWith('/')?norm:`/${norm}`;
    return `file://${encodeURI(prefixed)}`;
  }
  function safeMobileJson(val,depth=0){
    if(val==null||typeof val==='boolean')return val;
    if(typeof val==='number')return Number.isFinite(val)?val:0;
    if(typeof val==='bigint')return protoNum(val,0);
    if(typeof val==='string')return val.length>8192?val.slice(0,8192):val;
    if(typeof Uint8Array!=='undefined'&&val instanceof Uint8Array)return {byteLength:val.length};
    if(depth>3)return Array.isArray(val)?`[Array:${val.length}]`:'[Object]';
    if(Array.isArray(val))return val.slice(0,30).map(item=>safeMobileJson(item,depth+1));
    if(typeof val==='object'){
      const out={};
      let count=0;
      for(const [k,v] of Object.entries(val)){
        if(k==='$typeName'||typeof v==='function'||v===undefined)continue;
        if(++count>30)break;
        out[k]=safeMobileJson(v,depth+1);
      }
      return out;
    }
    return String(val);
  }
  function classifyMobileProvider(modelId='',label=''){
    const text=`${modelId} ${label}`.toLowerCase();
    if(text.includes('orchestrator'))return {provider:'antigravity',providerLabel:'Antigravity'};
    if(text.includes('gemini'))return {provider:'google',providerLabel:'Google'};
    if(text.includes('claude'))return {provider:'anthropic',providerLabel:'Anthropic'};
    if(/gpt|openai|\bo[134]\b/.test(text))return {provider:'openai',providerLabel:'OpenAI'};
    return {provider:'other',providerLabel:'Other'};
  }
  function buildMobileModelCatalog(){
    const st=store()?.getState?.();
    const mcd=st?.userStatus?.cascadeModelConfigData||{};
    const rawConfigs=Array.isArray(mcd.clientModelConfigs)?mcd.clientModelConfigs:[];
    const groupedRaw=mcd.groupedModels&&typeof mcd.groupedModels==='object'?mcd.groupedModels:{};
    const groupKeys=Object.keys(groupedRaw).sort((a,b)=>b.length-a.length);
    const defaultEnum=protoNum(mcd.defaultOverrideModelConfig?.modelOrAlias?.choice?.value,0);
    const allModels=[];
    for(const m of rawConfigs){
      if(!m||typeof m!=='object')continue;
      const label=String(m.label||m.displayName||m.modelId||'').trim();
      const modelId=String(
        (typeof m.modelId==='string'&&m.modelId)
        ||(typeof m.modelOrAlias?.value==='string'&&m.modelOrAlias.value)
        ||(typeof m.model==='string'&&m.model)
        ||(typeof m.id==='string'&&m.id)
        ||label
      ).trim();
      if(!modelId&&!label)continue;
      const enumValue=m.modelOrAlias?.choice?.case==='model'?protoNum(m.modelOrAlias.choice.value,0):0;
      const {provider,providerLabel}=classifyMobileProvider(modelId,label);
      const matchedGroupKey=groupKeys.find(k=>modelId===k||modelId.startsWith(`${k}-`))||'';
      const groupObj=matchedGroupKey?groupedRaw[matchedGroupKey]:null;
      let effort='',effortLabel='';
      if(matchedGroupKey&&modelId.startsWith(`${matchedGroupKey}-`)){
        effort=modelId.slice(matchedGroupKey.length+1);
        const lv=(Array.isArray(groupObj?.supportedThinkingLevels)?groupObj.supportedThinkingLevels:[])
          .find(x=>String(x?.thinkingSuffix||'').toLowerCase()===effort.toLowerCase());
        effortLabel=String(lv?.thinkingDisplayName||effort).trim();
      }
      const contextWindowOptions=Array.isArray(m.contextWindowOptions)
        ?m.contextWindowOptions
          .filter(opt=>opt&&typeof opt.name==='string'&&opt.name.trim())
          .map(opt=>({
            id:opt.name.trim(),
            label:opt.name.trim(),
            description:String(opt.description||'').trim(),
            ...(opt.expensive?{expensive:true}:{})
          }))
        :[];
      const quotaRemaining=m.quotaInfo?.remainingFraction!=null&&Number.isFinite(Number(m.quotaInfo.remainingFraction))
        ?Number(m.quotaInfo.remainingFraction)
        :null;
      allModels.push({
        id:modelId||label,
        modelId:modelId||label,
        label:label||modelId,
        enumValue,
        disabled:Boolean(m.disabled),
        groupId:matchedGroupKey||modelId||label,
        groupLabel:String(groupObj?.displayName||label||modelId).trim(),
        provider,
        providerLabel,
        effort,
        effortLabel,
        tagTitle:String(m.tagTitle||'').trim(),
        description:String(m.tagDescription||m.description||'').trim(),
        supportsImages:Boolean(m.supportsImages),
        isDefault:Boolean(defaultEnum&&enumValue===defaultEnum),
        contextWindowOptions,
        ...(quotaRemaining!=null?{quotaRemaining}:{})
      });
    }
    const models=allModels.filter(m=>!m.disabled).map(({disabled,...rest})=>rest);
    const modelGroups=[];
    for(const [gk,gv] of Object.entries(groupedRaw)){
      if(!gv||typeof gv!=='object')continue;
      const levels=Array.isArray(gv.supportedThinkingLevels)?gv.supportedThinkingLevels:[];
      const efforts=[];
      for(const lv of levels){
        const suffix=String(lv?.thinkingSuffix||'').trim();
        if(!suffix)continue;
        const match=models.find(m=>m.modelId===`${gk}-${suffix}`||(m.groupId===gk&&m.effort.toLowerCase()===suffix.toLowerCase()));
        if(!match)continue;
        efforts.push({
          id:suffix,
          label:String(lv?.thinkingDisplayName||suffix).trim(),
          modelId:match.modelId,
          enumValue:match.enumValue,
          labelFull:match.label
        });
      }
      if(!efforts.length)continue;
      const first=models.find(m=>m.groupId===gk)||models[0];
      modelGroups.push({
        id:gk,
        displayName:String(gv.displayName||gk).trim(),
        provider:first?.provider||'other',
        providerLabel:first?.providerLabel||'Other',
        defaultThinkingSuffix:String(gv.defaultThinkingSuffix||'').trim(),
        efforts
      });
    }
    return {allModels,models,modelGroups,defaultEnum};
  }
  function findModelInCatalog(catalog,query){
    if(!catalog||!Array.isArray(catalog.allModels))return null;
    if(typeof query==='number'&&query>0){
      return catalog.allModels.find(m=>m.enumValue===query)||null;
    }
    const raw=String(query||'').trim();
    if(!raw)return null;
    if(/^\d+$/.test(raw)){
      const num=Number(raw);
      const byNum=catalog.allModels.find(m=>m.enumValue===num);
      if(byNum)return byNum;
    }
    const lower=raw.toLowerCase();
    return catalog.allModels.find(m=>m.modelId.toLowerCase()===lower||m.label.toLowerCase()===lower)
      ||catalog.models.find(m=>m.groupId.toLowerCase()===lower&&m.isDefault)
      ||catalog.models.find(m=>m.groupId.toLowerCase()===lower&&m.effort.toLowerCase()==='high')
      ||catalog.models.find(m=>m.groupId.toLowerCase()===lower)
      ||catalog.allModels.find(m=>m.modelId.toLowerCase().includes(lower)||m.label.toLowerCase().includes(lower))
      ||null;
  }
  function resolveSessionModelSelection(cascadeId,catalog,traj=null){
    const st=store()?.getState?.();
    const ms=st?.modelSelection||{};
    const convoSel=cascadeId?ms?.byConversation?.[cascadeId]:null;
    const defSel=ms?.default||null;
    let modelEnum=protoNum(convoSel?.model,0);
    let contextWindow=typeof convoSel?.contextWindow==='string'?convoSel.contextWindow:'';
    if(!modelEnum&&traj){
      const gens=Array.isArray(traj.generatorMetadata)?traj.generatorMetadata:[];
      for(let i=gens.length-1;i>=0;i--){
        const g=gens[i];
        const pm=protoNum(g?.plannerConfig?.planModel,0);
        const cm=g?.metadata?.case==='chatModel'?protoNum(g.metadata.value?.model,0):0;
        if(pm>0||cm>0){modelEnum=pm||cm;break;}
      }
    }
    if(!modelEnum){
      modelEnum=protoNum(defSel?.model,0)||catalog.defaultEnum||0;
      if(!contextWindow&&typeof defSel?.contextWindow==='string')contextWindow=defSel.contextWindow;
    }
    const matched=findModelInCatalog(catalog,modelEnum)
      ||(convoSel?.customLabel?findModelInCatalog(catalog,convoSel.customLabel):null)
      ||findModelInCatalog(catalog,capabilities()?.model||'')
      ||catalog.models.find(m=>m.isDefault)
      ||catalog.models[0]
      ||null;
    return {
      modelId:matched?.modelId||'',
      label:matched?.label||String(convoSel?.customLabel||capabilities()?.model||''),
      enumValue:matched?.enumValue||modelEnum||0,
      groupId:matched?.groupId||'',
      effort:matched?.effort||'',
      contextWindow,
      contextWindowOptions:matched?.contextWindowOptions||[]
    };
  }
  function settingsPrefStore(){
    try{
      for(const p of providers(pageSource())){
        const v=p?.value;
        if(typeof v?.getState==='function'){
          let st=null;
          try{st=v.getState();}catch{}
          if(st&&typeof st.getPrefValue==='function')return st;
        }
      }
    }catch{}
    return null;
  }
  function isConversationScopedPermissionsEnabled(){
    try{
      const feat=featureRegistry();
      if(feat?.get?.('conversationScopedPermissions')?.enabled!==true)return false;
      const policy=providers(pageSource()).find(p=>p?.value&&typeof p.value==='object'&&'permissionsV2InEffect' in p.value)?.value;
      return policy?policy.permissionsV2InEffect===true:true;
    }catch{return false;}
  }
  function permissionIdFromAutoExec(autoExec){
    const n=protoNum(autoExec,0);
    if(n===3)return 'bypassPermissions';
    if(n===2)return 'auto';
    if(n===1||n===4)return 'default';
    return '';
  }
  function buildPrefPatchForPermission(presetEnum){
    if(presetEnum===3){
      return {enableTerminalSandbox:false,cascadeAutoExecutionPolicy:3,nonWorkspaceFileAccessPolicy:1,permissionPreset:3};
    }
    if(presetEnum===6){
      return {enableTerminalSandbox:true,cascadeAutoExecutionPolicy:2,nonWorkspaceFileAccessPolicy:2,permissionPreset:6};
    }
    if(presetEnum===1){
      return {enableTerminalSandbox:true,cascadeAutoExecutionPolicy:4,nonWorkspaceFileAccessPolicy:2,permissionPreset:1};
    }
    return {enableTerminalSandbox:false,cascadeAutoExecutionPolicy:1,nonWorkspaceFileAccessPolicy:2,permissionPreset:2};
  }
  function readLocalPrefPermissionSync(){
    const pref=settingsPrefStore();
    if(!pref)return '';
    try{
      const explicit=protoNum(pref.getPrefValue('permissionPreset'),0);
      if(MOBILE_PERMISSION_ENUM_TO_ID[explicit])return MOBILE_PERMISSION_ENUM_TO_ID[explicit];
      const autoExec=protoNum(pref.getPrefValue('cascadeAutoExecutionPolicy'),0);
      const fromAuto=permissionIdFromAutoExec(autoExec);
      if(fromAuto)return fromAuto;
    }catch{}
    return '';
  }
  function readProjectPermissionOverride(projectId=''){
    const pid=normalizeProjectTarget(projectId||'');
    if(!pid||pid==='outside-of-project')return '';
    try{
      const pms=providers(pageSource()).find(p=>p.value?.core?.projectManagementService)?.value?.core?.projectManagementService;
      const settings=pms?.getProjectStateProvider?.(pid)?.getState?.()?.project?.settings;
      if(!settings||typeof settings!=='object')return '';
      const pEnum=protoNum(settings.permissionPreset,0);
      if(MOBILE_PERMISSION_ENUM_TO_ID[pEnum])return MOBILE_PERMISSION_ENUM_TO_ID[pEnum];
      return permissionIdFromAutoExec(settings.autoExecutionPolicy);
    }catch{return '';}
  }
  function readEffectivePermission(cascadeId,summary,globalPermission){
    const convEnum=protoNum(summary?.annotations?.permissionPreset,0);
    if(MOBILE_PERMISSION_ENUM_TO_ID[convEnum])return MOBILE_PERMISSION_ENUM_TO_ID[convEnum];
    const pid=summary?.trajectoryMetadata?.projectId||summary?.projectId||(cascadeId?conversationProjectId(cascadeId):'');
    const projPerm=readProjectPermissionOverride(pid);
    if(projPerm)return projPerm;
    return globalPermission||'default';
  }
  function readGlobalPermissionSync(){
    const localPerm=readLocalPrefPermissionSync();
    if(localPerm){
      cachedGlobalPermissionPreset=localPerm;
      cachedGlobalPermissionFetchedAt=Date.now();
      return localPerm;
    }
    const now=Date.now();
    if(cachedGlobalPermissionPreset&&(now-cachedGlobalPermissionFetchedAt)<5000){
      return cachedGlobalPermissionPreset;
    }
    try{
      const stored=persistedSidebarValue('permissionPreset');
      if(typeof stored==='string'){
        const mappedEnum=MOBILE_PERMISSION_ID_TO_ENUM[stored.toLowerCase()];
        const mappedId=mappedEnum!=null?MOBILE_PERMISSION_ENUM_TO_ID[mappedEnum]:'';
        if(mappedId){
          cachedGlobalPermissionPreset=mappedId;
          cachedGlobalPermissionFetchedAt=now;
          return mappedId;
        }
      }
    }catch{}
    if(!globalPermissionFetchInFlight){
      let svc=sendService;
      try{svc ||= service();}catch{}
      if(typeof svc?.getPermissionSettings==='function'){
        globalPermissionFetchInFlight=Promise.resolve(svc.getPermissionSettings({}))
          .then(res=>{
            const id=MOBILE_PERMISSION_ENUM_TO_ID[protoNum(res?.globalPreset,0)]||'';
            if(id){
              cachedGlobalPermissionPreset=id;
              cachedGlobalPermissionFetchedAt=Date.now();
            }
            return id;
          })
          .catch(()=>'')
          .finally(()=>{globalPermissionFetchInFlight=null;});
      }
    }
    return cachedGlobalPermissionPreset||'default';
  }
  async function ensureGlobalPermissionPreset(svc){
    const localPerm=readLocalPrefPermissionSync();
    if(localPerm){
      cachedGlobalPermissionPreset=localPerm;
      cachedGlobalPermissionFetchedAt=Date.now();
      return localPerm;
    }
    const now=Date.now();
    if(cachedGlobalPermissionPreset&&(now-cachedGlobalPermissionFetchedAt)<5000){
      return cachedGlobalPermissionPreset;
    }
    if(typeof svc?.getPermissionSettings==='function'){
      try{
        const res=await svc.getPermissionSettings({});
        const id=MOBILE_PERMISSION_ENUM_TO_ID[protoNum(res?.globalPreset,0)]||'';
        if(id){
          cachedGlobalPermissionPreset=id;
          cachedGlobalPermissionFetchedAt=Date.now();
          return id;
        }
      }catch{}
    }
    return readGlobalPermissionSync();
  }
  function mobileListWorkspace(){
    const activeId=activeRouteCascadeId();
    const focused=typeof document==='undefined'?true:(document.hasFocus?.()!==false);
    const dir=conversationDirectory(activeId,focused);
    const summaries=store()?.getState?.()?.trajectorySummaries?.summaries||{};
    const cap=capabilities();
    const catalog=buildMobileModelCatalog();
    const globalPermission=readGlobalPermissionSync();
    const rawPinnedProjects=persistedSidebarValue('pinnedProjectIds');
    const pinnedProjectSet=new Set(Array.isArray(rawPinnedProjects)?rawPinnedProjects.filter(x=>typeof x==='string'):[]);
    const branchByProject=new Map();
    const branchByFolder=new Map();
    const conversations=[];
    for(const rec of Object.values(dir.byId||{})){
      if(!rec||rec.archived)continue;
      const summary=summaries?.[rec.id]||null;
      const exec=executionState(rec.id);
      const waiting=Boolean(exec?.live?.waiting||(exec?.waitingStepsCount||0)>0||(Array.isArray(summary?.waitingSteps)&&summary.waitingSteps.length>0));
      const errorText=String(exec?.live?.errorText||exec?.live?.genError||'').trim();
      const failed=Boolean(errorText||summary?.status===5||summary?.hasError);
      const running=isMobileMainSessionOwnRunning(summary,exec);
      const backgroundActive=hasMobileBackgroundActivity(summary,exec);
      const unread=Boolean(rec.unread);
      const pinned=Boolean(summary?.annotations?.pinned);
      const status=waiting?'needsInput':running?'running':'idle';
      const branch=String(summary?.workspaces?.[0]?.branchName||summary?.trajectoryMetadata?.workspaces?.[0]?.branchName||'').trim();
      const localPath=fileUriToLocalPath(rec.workspaceUri||'');
      if(branch){
        if(rec.projectId&&(!branchByProject.has(rec.projectId)||(rec.updatedAtMs||0)>branchByProject.get(rec.projectId).ts)){
          branchByProject.set(rec.projectId,{branch,ts:rec.updatedAtMs||0});
        }
        const fKey=folderKey(rec.workspaceUri||'');
        if(fKey&&(!branchByFolder.has(fKey)||(rec.updatedAtMs||0)>branchByFolder.get(fKey).ts)){
          branchByFolder.set(fKey,{branch,ts:rec.updatedAtMs||0});
        }
      }
      const selModel=resolveSessionModelSelection(rec.id,catalog,null);
      const permission=readEffectivePermission(rec.id,summary,globalPermission);
      const mode=summary?.annotations?.planExecute?'plan':'agent';
      conversations.push({
        id:rec.id,
        cascadeId:rec.id,
        title:rec.title||rec.id.slice(0,8),
        projectId:rec.projectId||'',
        projectName:rec.projectName||'',
        workspaceUri:rec.workspaceUri||'',
        localPath,
        branch,
        status,
        running,
        ...(backgroundActive?{hasBackgroundActivity:true}:{}),
        waiting,
        failed,
        unread,
        pinned,
        viewing:Boolean(rec.viewing),
        updatedAtMs:Number(rec.updatedAtMs)||0,
        model:selModel.label||selModel.modelId||'',
        modelId:selModel.modelId||'',
        modelEnum:selModel.enumValue||0,
        mode,
        permission,
        ...(errorText?{error:errorText}:{})
      });
    }
    conversations.sort((a,b)=>(b.updatedAtMs-a.updatedAtMs)||a.id.localeCompare(b.id));
    const projectMap=new Map();
    for(const proj of movableProjects()){
      const folderUri=String(proj.folderUri||'').trim();
      const fKey=folderKey(folderUri);
      const branch=branchByProject.get(proj.id)?.branch||branchByFolder.get(fKey)?.branch||'';
      projectMap.set(proj.id,{
        id:proj.id,
        name:proj.name,
        folderUri,
        localPath:fileUriToLocalPath(folderUri),
        branch,
        pinned:pinnedProjectSet.has(proj.id),
        kind:proj.kind||'folder'
      });
    }
    for(const proj of dir.projects||[]){
      if(proj.projectId&&!projectMap.has(proj.projectId)){
        const sampleConvo=conversations.find(c=>c.projectId===proj.projectId&&c.workspaceUri);
        const folderUri=sampleConvo?.workspaceUri||'';
        projectMap.set(proj.projectId,{
          id:proj.projectId,
          name:proj.label||proj.projectId,
          folderUri,
          localPath:fileUriToLocalPath(folderUri),
          branch:branchByProject.get(proj.projectId)?.branch||'',
          pinned:pinnedProjectSet.has(proj.projectId),
          kind:folderUri.includes('/ssh-projects/')?'ssh':'folder'
        });
      }
    }
    const activeSel=resolveSessionModelSelection(activeId,catalog,null);
    return {
      ok:true,
      activeCascadeId:activeId||'',
      email:cap.email||'',
      currentModel:activeSel.label||cap.model||'',
      currentModelId:activeSel.modelId||'',
      globalPermission,
      projects:[...projectMap.values()],
      conversations:conversations.slice(0,200),
      models:catalog.models,
      modelGroups:catalog.modelGroups,
      permissionPresets:MOBILE_PERMISSION_PRESETS.map(p=>({...p}))
    };
  }
  function stepNumericIndex(item,fallbackIdx){
    if(typeof HU==='function'){
      const n=Number(HU(item?.metadata));
      if(Number.isInteger(n)&&n>=0)return n;
    }
    const srcIdx=item?.metadata?.sourceTrajectoryStepInfo?.stepIndex;
    if(Number.isInteger(srcIdx)&&srcIdx>=0)return srcIdx;
    if(Number.isInteger(item?.metadata?.index)&&item.metadata.index>=0)return item.metadata.index;
    return fallbackIdx;
  }
  function extractCodeActionDiffLines(diffBlock,maxChars=MOBILE_MAX_OUTPUT_CHARS){
    if(!diffBlock||typeof diffBlock!=='object')return null;
    const rawLines=Array.isArray(diffBlock.lines)?diffBlock.lines
      :(Array.isArray(diffBlock.diffLines)?diffBlock.diffLines:[]);
    if(!rawLines.length)return null;
    const lines=[];
    let totalChars=0;
    for(const ln of rawLines){
      if(lines.length>=400||totalChars>=maxChars)break;
      const text=String(ln?.text??ln?.content??'');
      totalChars+=text.length;
      const rawType=ln?.type;
      let kind='context';
      if(rawType===1||rawType==='DIFF_LINE_TYPE_ADDED'||rawType==='added'||rawType==='add')kind='add';
      else if(rawType===2||rawType==='DIFF_LINE_TYPE_REMOVED'||rawType==='removed'||rawType==='remove'||rawType==='del')kind='remove';
      const entry={type:kind,text};
      if(ln?.lineNumber!=null)entry.lineNumber=protoNum(ln.lineNumber,0);
      else if(ln?.newLineNumber!=null)entry.lineNumber=protoNum(ln.newLineNumber,0);
      else if(ln?.oldLineNumber!=null)entry.lineNumber=protoNum(ln.oldLineNumber,0);
      lines.push(entry);
    }
    return lines.length?lines:null;
  }
  function extractStepUsageFromGenMeta(gen){
    const chat=gen?.metadata?.case==='chatModel'?gen.metadata.value:null;
    const u=chat?.usage||null;
    if(!u)return null;
    return {
      inputTokens:protoNum(u.inputTokens,0),
      outputTokens:protoNum(u.outputTokens,0),
      thinkingOutputTokens:protoNum(u.thinkingOutputTokens,0),
      responseOutputTokens:protoNum(u.responseOutputTokens,0),
      cacheReadTokens:protoNum(u.cacheReadTokens,0),
      cacheWriteTokens:protoNum(u.cacheWriteTokens,0),
      model:protoNum(u.model||chat?.model,0),
      modelDisplayName:String(chat?.modelDisplayName||'').trim()
    };
  }
  function buildMobilePendingInteraction(rawSteps,trajectoryId,summary){
    let targetStep=null;
    let targetStepIndex=-1;
    for(let i=rawSteps.length-1;i>=0;i--){
      const st=rawSteps[i];
      if(st?.requestedInteraction?.interaction?.case&&(st.status===9||st.status==='WAITING')){
        targetStep=st;
        targetStepIndex=stepNumericIndex(st,i);
        break;
      }
    }
    if(!targetStep&&Array.isArray(summary?.waitingSteps)&&summary.waitingSteps.length){
      const ws=summary.waitingSteps[0];
      const wsIdx=Number.isInteger(ws?.stepIndex)?ws.stepIndex:-1;
      if(wsIdx>=0){
        const matched=rawSteps.find((s,idx)=>stepNumericIndex(s,idx)===wsIdx);
        if(matched?.requestedInteraction?.interaction?.case){
          targetStep=matched;
          targetStepIndex=wsIdx;
        }
      }
    }
    if(!targetStep)return null;
    const req=targetStep.requestedInteraction?.interaction||{};
    const iCase=String(req.case||'').trim();
    const spec=req.value||{};
    const stepCase=String(targetStep.step?.case||'');
    const stepVal=targetStep.step?.value||{};
    const requestId=`${trajectoryId}:${targetStepIndex}:${iCase}`;
    const toolName=String(targetStep?.metadata?.toolCall?.name||spec?.resource?.action||stepCase||iCase).trim();
    if(iCase==='askQuestion'){
      const questions=(Array.isArray(spec.questions)?spec.questions:(Array.isArray(stepVal.questions)?stepVal.questions:[])).map(q=>({
        question:String(q?.question||'').trim(),
        isMultiSelect:Boolean(q?.isMultiSelect),
        options:(Array.isArray(q?.options)?q.options:[]).map(o=>({
          id:String(o?.id||o?.text||'').trim(),
          text:String(o?.text||o?.id||'').trim()
        })).filter(o=>o.id||o.text)
      }));
      return {
        requestId,
        trajectoryId,
        stepIndex:targetStepIndex,
        interactionCase:iCase,
        kind:'question',
        title:questions[0]?.question||'Question',
        toolName:toolName||'ask_question',
        questions
      };
    }
    if(iCase==='permission'){
      const action=String(spec.resource?.action||'').trim();
      const target=String(spec.resource?.target||'').trim();
      const reason=String(spec.reason||'').trim();
      const actionDescription=String(spec.actionDescription||'').trim();
      const suggestedPersistPattern=String(spec.suggestedPersistPattern||'').trim();
      const rawScopes=Array.isArray(spec.approvalScopeFilter)?spec.approvalScopeFilter:[];
      const allowedScopes=rawScopes.map(s=>MOBILE_SCOPE_ENUM_TO_ID[protoNum(s,0)]).filter(Boolean);
      const persistBlocked=protoNum(spec.persistSuggestionType,0)===2;
      const allowAlways=!persistBlocked&&(allowedScopes.length===0||allowedScopes.some(s=>s!=='once'));
      const command=stepCase==='runCommand'
        ?String(stepVal.commandLine||stepVal.proposedCommandLine||target||'').trim()
        :(/command|shell|bash|exec/i.test(action)?target:'');
      const cwd=stepCase==='runCommand'?String(stepVal.cwd||'').trim():'';
      return {
        requestId,
        trajectoryId,
        stepIndex:targetStepIndex,
        interactionCase:iCase,
        kind:'approval',
        title:actionDescription||reason||action||toolName||'Permission required',
        toolName:toolName||action||'permission',
        reason,
        action,
        target,
        ...(command?{command}:{}),
        ...(cwd?{cwd}:{}),
        allowAlways,
        ...(allowAlways?{alwaysLabel:suggestedPersistPattern?`Always allow ${suggestedPersistPattern}`:'Always allow'}:{}),
        ...(suggestedPersistPattern?{suggestedPersistPattern}:{}),
        allowedScopes:allowedScopes.length?allowedScopes:['once','conversation','workspace']
      };
    }
    if(iCase==='runCommand'){
      const command=String(stepVal.proposedCommandLine||stepVal.commandLine||spec.proposedCommandLine||'').trim();
      return {
        requestId,
        trajectoryId,
        stepIndex:targetStepIndex,
        interactionCase:iCase,
        kind:'approval',
        title:'Run command',
        toolName:'run_command',
        reason:'',
        action:'run_command',
        target:command,
        command,
        cwd:String(stepVal.cwd||'').trim(),
        allowAlways:false,
        allowedScopes:['once']
      };
    }
    if(iCase==='filePermission'){
      const uri=String(spec.absolutePathUri||stepVal.filePermissionRequest?.absolutePathUri||'').trim();
      const path=fileUriToLocalPath(uri);
      return {
        requestId,
        trajectoryId,
        stepIndex:targetStepIndex,
        interactionCase:iCase,
        kind:'approval',
        title:`File access: ${path||uri}`,
        toolName:toolName||'file_permission',
        reason:protoNum(spec.blockReason,0)===2?'Gitignored file':'Outside workspace',
        action:'file_permission',
        target:uri||path,
        path,
        allowAlways:true,
        alwaysLabel:'Always allow in conversation',
        allowedScopes:['once','conversation','workspace']
      };
    }
    return {
      requestId,
      trajectoryId,
      stepIndex:targetStepIndex,
      interactionCase:iCase,
      kind:'approval',
      title:String(spec.title||spec.message||spec.actionDescription||toolName||iCase).trim(),
      toolName:toolName||iCase,
      reason:String(spec.reason||spec.message||'').trim(),
      action:iCase,
      target:String(spec.url||spec.serverName||spec.toolName||'').trim(),
      allowAlways:false,
      allowedScopes:['once']
    };
  }
  function detectMobilePendingPlan(normalizedSteps){
    let lastUserIdx=-1;
    for(let i=normalizedSteps.length-1;i>=0;i--){
      if(normalizedSteps[i].case==='userInput'){lastUserIdx=i;break;}
    }
    const tail=lastUserIdx>=0?normalizedSteps.slice(lastUserIdx+1):normalizedSteps;
    let candidate=null;
    for(const st of tail){
      if(st.case==='notifyUser'){
        const uris=Array.isArray(st.reviewAbsoluteUris)?st.reviewAbsoluteUris:[];
        if(uris.length&&(st.askForUserFeedback||st.isBlocking||!st.shouldAutoProceed)){
          candidate={
            artifactUri:uris[0],
            summary:st.message||'',
            message:st.message||'',
            stepIndex:st.stepIndex,
            awaiting:true
          };
        }
      }else if(st.case==='codeAction'&&st.isArtifactFile&&st.artifactMetadata?.requestFeedback===true&&st.uri){
        candidate={
          artifactUri:st.uri,
          summary:String(st.artifactMetadata.summary||'').trim(),
          message:String(st.artifactMetadata.summary||'').trim(),
          stepIndex:st.stepIndex,
          awaiting:true
        };
      }
    }
    return candidate;
  }
  function extractGenericRenderInfo(rInfo){
    if(!rInfo||typeof rInfo!=='object')return {title:'',titlePrefix:'',markdown:'',agentRef:null};
    const titlePrefix=String(rInfo.titlePrefix||'').trim();
    const parts=[];
    for(const tp of Array.isArray(rInfo.titleParts)?rInfo.titleParts:[]){
      const p=tp?.part&&typeof tp.part==='object'?tp.part:tp;
      if(!p)continue;
      const v=p.value;
      if(typeof v==='string'&&v.trim())parts.push(v.trim());
      else if(v&&typeof v==='object'){
        const s=String(v.text||v.label||v.name||v.title||v.path||'').trim();
        if(s)parts.push(s);
      }
    }
    const rawTitle=String(rInfo.title||'').trim();
    const title=rawTitle||[titlePrefix,parts.join(' ')].filter(Boolean).join(' ').trim();
    const mdParts=[];
    let agentRef=null;
    if(typeof rInfo.markdown==='string'&&rInfo.markdown.trim())mdParts.push(rInfo.markdown.trim());
    for(const cb of Array.isArray(rInfo.contentBlocks)?rInfo.contentBlocks:[]){
      const blk=cb?.block&&typeof cb.block==='object'?cb.block:cb;
      if(!blk)continue;
      const bCase=String(blk.case||'').trim();
      const bVal=blk.value;
      if(bCase==='agent'&&bVal&&typeof bVal==='object'&&!agentRef){
        const conversationId=String(bVal.conversationId||bVal.cascadeId||'').trim();
        const aTitle=String(bVal.title||'').trim();
        const subtitle=String(bVal.subtitle||'').trim();
        if(conversationId||aTitle)agentRef={conversationId,title:aTitle,subtitle};
      }else if(typeof bVal==='string'&&bVal.trim()){
        mdParts.push(bVal.trim());
      }else if(bVal&&typeof bVal==='object'){
        const s=String(bVal.markdown||bVal.text||bVal.content||bVal.code||'').trim();
        if(s)mdParts.push(s);
      }
    }
    return {title,titlePrefix,markdown:mdParts.join('\n\n'),agentRef};
  }
  function normalizeMobileStep(item,fallbackIdx,genMetaByStepIndex,subagentById,maxOutChars=MOBILE_MAX_OUTPUT_CHARS){
    const stepIndex=stepNumericIndex(item,fallbackIdx);
    const stepCase=String(item?.step?.case||'');
    const val=item?.step?.value||{};
    const status=protoNum(item?.status,0);
    const base={
      stepIndex,
      case:stepCase,
      type:protoNum(item?.type,0),
      status,
      statusName:MOBILE_STEP_STATUS_NAMES[status]||'unknown',
      createdAtMs:protoTimestampMs(item?.metadata?.createdAt),
      startedAtMs:protoTimestampMs(item?.metadata?.startedAt||item?.metadata?.viewableAt),
      completedAtMs:protoTimestampMs(item?.metadata?.completedAt||item?.metadata?.finishedGeneratingAt),
      executionId:String(item?.metadata?.executionId||''),
      generatorModel:protoNum(item?.metadata?.generatorModel,0)
    };
    if(stepCase==='userInput'){
      const items=Array.isArray(val.items)?val.items:[];
      const text=extractItemsPlainText(items)||String(val.userResponse||'').trim();
      const mentions=[];
      for(const it of items){
        const sc=it?.chunk?.case==='item'?it.chunk.value?.scopeItem:null;
        if(sc&&(sc.case==='file'||sc.case==='directory')&&sc.value?.absoluteUri){
          mentions.push({kind:sc.case,uri:String(sc.value.absoluteUri),path:fileUriToLocalPath(sc.value.absoluteUri)});
        }
      }
      const images=(Array.isArray(val.media)?val.media:[]).map(m=>({
        mimeType:String(m?.mimeType||''),
        displayName:String(m?.displayName||m?.description||''),
        uri:String(m?.uri||''),
        sizeBytes:protoNum(m?.intrinsicMetadata?.sizeBytes,m?.payload?.case==='inlineData'?(m.payload.value?.length||0):0)
      })).filter(m=>m.mimeType||m.uri||m.displayName);
      const approvedArtifactUris=(Array.isArray(val.artifactComments)?val.artifactComments:[])
        .filter(c=>protoNum(c?.approvalStatus,0)===1&&c?.artifactUri)
        .map(c=>String(c.artifactUri));
      return {
        ...base,
        text,
        ...(images.length?{images}:{}),
        ...(mentions.length?{mentions}:{}),
        ...(approvedArtifactUris.length?{approvedArtifactUris}:{}),
        clientMessageId:String(val.clientMessageId||''),
        isQueued:Boolean(val.isQueuedMessage)
      };
    }
    if(stepCase==='plannerResponse'){
      const response=String(val.response||'');
      const modifiedResponse=String(val.modifiedResponse||'');
      const toolCalls=(Array.isArray(val.toolCalls)?val.toolCalls:[]).map(tcItem=>({
        id:String(tcItem?.id||''),
        name:String(tcItem?.name||''),
        argumentsJson:clipMobileText(tcItem?.argumentsJson||'',Math.min(16384,maxOutChars))
      }));
      const gen=genMetaByStepIndex.get(stepIndex)||null;
      const usage=gen?extractStepUsageFromGenMeta(gen):null;
      return {
        ...base,
        thinking:String(val.thinking||''),
        thinkingSeconds:protoDurationSec(val.thinkingDuration),
        thinkingRedacted:Boolean(val.thinkingRedacted),
        response,
        modifiedResponse,
        text:modifiedResponse||response,
        toolCalls,
        stopReason:protoNum(val.stopReason,0),
        messageId:String(val.messageId||''),
        ...(usage?{usage}:{})
      };
    }
    if(stepCase==='runCommand'){
      const combined=val.combinedOutput?.full||val.combinedOutput?.truncated||val.combinedOutputSnapshot?.full||val.combinedOutputSnapshot?.truncated||'';
      const fallbackOut=[val.stdoutOutput?.full||val.stdoutOutput?.truncated||val.stdout||'',val.stderrOutput?.full||val.stderrOutput?.truncated||val.stderr||''].filter(Boolean).join('\n');
      const output=clipMobileText(combined||fallbackOut,maxOutChars);
      return {
        ...base,
        commandLine:String(val.commandLine||val.proposedCommandLine||val.command||''),
        proposedCommandLine:String(val.proposedCommandLine||''),
        cwd:String(val.cwd||''),
        shellName:String(val.shellName||''),
        blocking:Boolean(val.blocking),
        isDaemon:Boolean(val.isDaemon),
        exitCode:val.exitCode!=null?protoNum(val.exitCode,0):null,
        userRejected:Boolean(val.userRejected),
        timedOut:Boolean(val.timedOut),
        commandId:String(val.commandId||''),
        terminalId:String(val.terminalId||''),
        output
      };
    }
    if(stepCase==='viewFile'){
      const uri=String(val.absolutePathUri||'');
      return {
        ...base,
        uri,
        path:fileUriToLocalPath(uri),
        startLine:protoNum(val.startLine,0),
        endLine:protoNum(val.endLine,0),
        numLines:protoNum(val.numLines,0),
        numBytes:protoNum(val.numBytes,0),
        isSkillFile:Boolean(val.isSkillFile)
      };
    }
    if(stepCase==='codeAction'){
      const specCase=String(val.actionSpec?.spec?.case||'');
      const specVal=val.actionSpec?.spec?.value||{};
      const editRes=val.actionResult?.result?.case==='edit'?val.actionResult.result.value:null;
      const uri=String(
        editRes?.absoluteUri
        ||editRes?.absolutePathMigrateMeToUri
        ||specVal?.path?.absoluteUri
        ||specVal?.file?.absoluteUri
        ||specVal?.codeContext?.absoluteUri
        ||''
      ).trim();
      const diffLines=extractCodeActionDiffLines(editRes?.diff,maxOutChars);
      const art=val.artifactMetadata&&typeof val.artifactMetadata==='object'?{
        artifactType:protoNum(val.artifactMetadata.artifactType,0),
        summary:String(val.artifactMetadata.summary||''),
        version:protoNum(val.artifactMetadata.version,0),
        requestFeedback:Boolean(val.artifactMetadata.requestFeedback),
        userFacing:val.artifactMetadata.userFacing!==false
      }:null;
      return {
        ...base,
        kind:specCase||'edit',
        uri,
        path:fileUriToLocalPath(uri),
        description:String(val.description||val.codeInstruction||specVal?.instruction||''),
        isArtifactFile:Boolean(val.isArtifactFile),
        ...(art?{artifactMetadata:art}:{}),
        additions:protoNum(val.diffStats?.additions,0),
        deletions:protoNum(val.diffStats?.deletions,0),
        createFile:Boolean(editRes?.createFile||specCase==='createFile'),
        acknowledgementType:protoNum(val.acknowledgementType,0),
        ...(diffLines?{diffLines}:{})
      };
    }
    if(stepCase==='writeToFile'||stepCase==='proposeCode'||stepCase==='fileChange'){
      const uri=String(val.targetFile||val.absolutePathUri||val.fileUri||val.uri||'').trim();
      return {
        ...base,
        uri,
        path:fileUriToLocalPath(uri),
        description:String(val.description||val.instruction||''),
        additions:protoNum(val.diffStats?.additions,0),
        deletions:protoNum(val.diffStats?.deletions,0)
      };
    }
    if(stepCase==='grepSearch'){
      const uri=String(val.searchPathUri||val.searchPath||'');
      const rawMatches=Array.isArray(val.results)?val.results:(Array.isArray(val.matches)?val.matches:[]);
      return {
        ...base,
        query:String(val.query||''),
        uri,
        path:fileUriToLocalPath(uri),
        matchCount:protoNum(val.totalResults,rawMatches.length),
        results:rawMatches.slice(0,30).map(r=>safeMobileJson(r,0))
      };
    }
    if(stepCase==='find'){
      const uri=String(val.searchDirectory||val.searchDirectoryUri||'');
      const rawFiles=Array.isArray(val.files)?val.files:(Array.isArray(val.results)?val.results:[]);
      return {
        ...base,
        pattern:String(val.pattern||''),
        uri,
        path:fileUriToLocalPath(uri),
        results:rawFiles.slice(0,30).map(r=>typeof r==='string'?fileUriToLocalPath(r):safeMobileJson(r,0))
      };
    }
    if(stepCase==='listDirectory'){
      const uri=String(val.directoryPathUri||'');
      const rawRes=Array.isArray(val.results)?val.results:[];
      return {
        ...base,
        uri,
        path:fileUriToLocalPath(uri),
        results:rawRes.slice(0,50).map(r=>({name:String(r?.name||''),isDir:Boolean(r?.isDir),sizeBytes:protoNum(r?.sizeBytes,0)}))
      };
    }
    if(stepCase==='searchWeb'){
      const docs=Array.isArray(val.webDocuments)?val.webDocuments:[];
      return {
        ...base,
        query:String(val.query||''),
        domain:String(val.domain||''),
        summary:clipMobileText(val.summary||'',Math.min(16384,maxOutChars)),
        results:docs.slice(0,10).map(d=>({title:String(d?.title||''),url:String(d?.url||'')}))
      };
    }
    if(stepCase==='readUrlContent'){
      return {
        ...base,
        url:String(val.url||''),
        title:String(val.title||''),
        summary:clipMobileText(val.summary||val.content||'',Math.min(16384,maxOutChars))
      };
    }
    if(stepCase==='mcpTool'){
      const resText=val.result?.case==='resultString'
        ?String(val.result.value||'')
        :(val.result?JSON.stringify(safeMobileJson(val.result,0)):'');
      return {
        ...base,
        serverName:String(val.serverName||''),
        toolName:String(val.toolCall?.name||''),
        argumentsJson:clipMobileText(val.toolCall?.argumentsJson||'',Math.min(16384,maxOutChars)),
        output:clipMobileText(resText,maxOutChars),
        userRejected:Boolean(val.userRejected)
      };
    }
    if(stepCase==='invokeSubagent'){
      const specs=Array.isArray(val.subagents)?val.subagents:[];
      const results=Array.isArray(val.results)?val.results:[];
      const list=specs.map((sp,idx)=>{
        const res=results[idx]||{};
        const cid=String(res.conversationId||'');
        const liveSub=cid?subagentById.get(cid):null;
        return {
          typeName:String(sp?.typeName||''),
          role:String(sp?.role||liveSub?.title||sp?.typeName||'Subagent'),
          prompt:clipMobileText(sp?.initialPrompt||'',2048),
          model:protoNum(sp?.model,0),
          conversationId:cid,
          status:liveSub?.status||(status===3?'done':status===2?'running':'pending'),
          stepCount:liveSub?.stepCount||0
        };
      });
      if(!list.length&&(val.subagentName||val.conversationId)){
        const cid=String(val.conversationId||'');
        const liveSub=cid?subagentById.get(cid):null;
        list.push({
          typeName:String(val.subagentName||''),
          role:String(liveSub?.title||val.subagentName||'Subagent'),
          prompt:clipMobileText(val.prompt||'',2048),
          model:0,
          conversationId:cid,
          status:liveSub?.status||(status===3?'done':'running'),
          stepCount:liveSub?.stepCount||0
        });
      }
      return {...base,taskMode:Boolean(val.taskMode),subagents:list};
    }
    if(stepCase==='notifyUser'){
      return {
        ...base,
        message:String(val.notificationContent||val.message||'').trim(),
        reviewAbsoluteUris:Array.isArray(val.reviewAbsoluteUris)?val.reviewAbsoluteUris.map(String):[],
        isBlocking:Boolean(val.isBlocking),
        shouldAutoProceed:Boolean(val.shouldAutoProceed),
        askForUserFeedback:Boolean(val.askForUserFeedback),
        diffsUri:String(val.diffsUri||'')
      };
    }
    if(stepCase==='askQuestion'){
      return {
        ...base,
        questions:(Array.isArray(val.questions)?val.questions:[]).map(q=>({
          question:String(q?.question||''),
          isMultiSelect:Boolean(q?.isMultiSelect),
          options:(Array.isArray(q?.options)?q.options:[]).map(o=>({id:String(o?.id||''),text:String(o?.text||'')})),
          selectedOptionIds:Array.isArray(q?.selectedOptionIds)?q.selectedOptionIds.map(String):[],
          writeInResponse:String(q?.writeInResponse||''),
          skipped:Boolean(q?.skipped)
        }))
      };
    }
    if(stepCase==='errorMessage'){
      const errObj=val.error||val||{};
      return {
        ...base,
        message:String(errObj.userErrorMessage||errObj.shortError||errObj.message||'').trim(),
        shortError:String(errObj.shortError||'').trim(),
        shouldShowUser:val.shouldShowUser!==false
      };
    }
    if(stepCase==='checkpoint'){
      return {
        ...base,
        checkpointIndex:protoNum(val.checkpointIndex,0),
        sessionSummary:clipMobileText(val.sessionSummary||'',4096),
        userIntent:clipMobileText(val.userIntent||'',2048),
        includedStepIndexStart:protoNum(val.includedStepIndexStart,0),
        includedStepIndexEnd:protoNum(val.includedStepIndexEnd,0)
      };
    }
    if(stepCase==='generic'){
      const rInfo=val.result?.stepRenderInfo||{};
      const extracted=extractGenericRenderInfo(rInfo);
      const toolName=String(item?.metadata?.toolCall?.name||extracted.title||'tool').trim();
      const rawOut=String(val.result?.result||'');
      const md=clipMobileText(extracted.markdown,Math.min(16384,maxOutChars));
      const out=clipMobileText(rawOut||extracted.markdown,maxOutChars);
      return {
        ...base,
        toolName,
        title:extracted.title,
        ...(extracted.titlePrefix?{titlePrefix:extracted.titlePrefix}:{}),
        hidden:Boolean(rInfo.hidden),
        markdown:md,
        output:out,
        args:safeMobileJson(val.args||{},0),
        ...(extracted.agentRef?{agentRef:extracted.agentRef}:{})
      };
    }
    if(stepCase==='systemMessage'){
      return {
        ...base,
        eventType:String(val.eventType||''),
        message:clipMobileText(val.message||'',4096)
      };
    }
    return {
      ...base,
      toolName:String(item?.metadata?.toolCall?.name||stepCase||'step').trim(),
      raw:safeMobileJson(val,0)
    };
  }
  function mergeLiveSliceSteps(baseSteps,agentState){
    const slice=agentState?.trajectorySlice;
    const liveSteps=Array.isArray(slice?.stepsInSlice)?slice.stepsInSlice:null;
    if(!liveSteps||!liveSteps.length)return baseSteps;
    const baseSliceIdx=protoNum(slice?.stepsSlice?.startIndex,0);
    const merged=baseSteps.slice();
    const indexToPos=new Map();
    for(let i=0;i<merged.length;i++)indexToPos.set(stepNumericIndex(merged[i],i),i);
    for(let j=0;j<liveSteps.length;j++){
      const liveItem=liveSteps[j];
      if(!liveItem)continue;
      const idx=stepNumericIndex(liveItem,baseSliceIdx+j);
      const pos=indexToPos.get(idx);
      if(pos===undefined){
        indexToPos.set(idx,merged.length);
        merged.push(liveItem);
      }else{
        const cur=merged[pos];
        const curVal=cur?.step?.value||{};
        const liveVal=liveItem?.step?.value||{};
        const liveRicher=Boolean(
          liveItem.requestedInteraction&&!cur?.requestedInteraction
          ||liveItem.status!==cur?.status
          ||String(liveVal.response||'').length>String(curVal.response||'').length
          ||String(liveVal.thinking||'').length>String(curVal.thinking||'').length
          ||(Array.isArray(liveVal.toolCalls)?liveVal.toolCalls.length:0)>(Array.isArray(curVal.toolCalls)?curVal.toolCalls.length:0)
        );
        if(liveRicher)merged[pos]=liveItem;
      }
    }
    return merged;
  }
  function buildMobileChoices(cascadeId,catalog,selModel,summary,globalPermission){
    const choices=[];
    if(catalog.models.length){
      choices.push({
        kind:'model',
        selected:selModel.modelId||catalog.models[0].modelId,
        options:catalog.models.map(m=>({
          id:m.modelId,
          label:m.label,
          ...(m.description?{description:m.description}:{}),
          group:m.provider,
          groupLabel:m.providerLabel
        }))
      });
    }
    const group=catalog.modelGroups.find(g=>g.id===selModel.groupId);
    if(group&&group.efforts.length>1){
      choices.push({
        kind:'effort',
        selected:selModel.effort||group.defaultThinkingSuffix||group.efforts[0].id,
        options:group.efforts.map(e=>({id:e.id,label:e.label}))
      });
    }
    if(Array.isArray(selModel.contextWindowOptions)&&selModel.contextWindowOptions.length){
      choices.push({
        kind:'context',
        selected:selModel.contextWindow||selModel.contextWindowOptions[0].id,
        options:selModel.contextWindowOptions.map(c=>({
          id:c.id,
          label:c.label,
          ...(c.description?{description:c.description}:{})
        }))
      });
    }
    const effectivePerm=readEffectivePermission(cascadeId,summary,globalPermission);
    choices.push({
      kind:'permission',
      selected:effectivePerm,
      options:MOBILE_PERMISSION_PRESETS.map(p=>({
        id:p.id,
        label:p.label,
        description:p.description,
        ...(p.caution?{caution:true}:{})
      }))
    });
    choices.push({
      kind:'mode',
      selected:summary?.annotations?.planExecute?'plan':'agent',
      options:[
        {id:'agent',label:'Agent',description:'Execute directly and interactively'},
        {id:'plan',label:'Plan & Execute',description:'Draft an implementation plan before executing'}
      ]
    });
    return choices;
  }
  async function mobileReadSession(cascadeId,{window:windowSize,before}={}) {
    if(!validCascadeId(cascadeId))throw new Error('会话 ID 无效');
    let svc=sendService;
    try{svc ||= service();}catch{}
    if(typeof svc?.getCascadeTrajectory!=='function')throw new Error('当前 Antigravity 客户端暂不支持读取会话轨迹');
    const globalPermission=await ensureGlobalPermissionPreset(svc);
    const data=await svc.getCascadeTrajectory({cascadeId});
    const traj=data?.trajectory||{};
    const trajectoryId=String(traj.trajectoryId||data?.trajectoryId||cascadeId);
    let agentState=resolveAgentProvider(cascadeId)?.getState?.()||null;
    if(!agentState)agentState=await fetchTransientAgentState(svc,cascadeId);
    const rawSteps=mergeLiveSliceSteps(Array.isArray(traj.steps)?traj.steps:[],agentState);
    const genMetas=[
      ...(Array.isArray(traj.generatorMetadata)?traj.generatorMetadata:[]),
      ...(Array.isArray(agentState?.trajectorySlice?.generatorMetadatasInSlice)?agentState.trajectorySlice.generatorMetadatasInSlice:[])
    ];
    const genMetaByStepIndex=new Map();
    for(const gm of genMetas){
      if(!gm||!Array.isArray(gm.stepIndices))continue;
      for(const idx of gm.stepIndices){
        const n=protoNum(idx,-1);
        if(n>=0)genMetaByStepIndex.set(n,gm);
      }
    }
    const subagentList=subagents(cascadeId);
    const subagentById=new Map(subagentList.map(s=>[s.id,s]));
    const normalizedSteps=rawSteps.map((st,idx)=>normalizeMobileStep(st,idx,genMetaByStepIndex,subagentById));
    const summary=store()?.getState?.()?.trajectorySummaries?.summaries?.[cascadeId]||null;
    const exec=executionState(cascadeId);
    const pendingInteraction=buildMobilePendingInteraction(rawSteps,trajectoryId,summary);
    const pendingPlan=pendingInteraction?null:detectMobilePendingPlan(normalizedSteps);
    const waiting=Boolean(pendingInteraction||exec?.live?.waiting||(exec?.waitingStepsCount||0)>0||(Array.isArray(summary?.waitingSteps)&&summary.waitingSteps.length>0));
    const running=isMobileMainSessionOwnRunning(summary,exec,data?.status);
    const backgroundActive=hasMobileBackgroundActivity(summary,exec);
    const status=waiting?'needsInput':running?'running':'idle';
    const lastNorm=normalizedSteps.at(-1)||null;
    const live={
      running,
      waiting,
      status,
      hasBackgroundActivity:backgroundActive,
      lastCase:exec?.live?.lastCase||lastNorm?.case||'',
      lastStatus:exec?.live?.lastStatus??lastNorm?.status??0,
      toolName:exec?.live?.toolName||lastNorm?.toolName||'',
      hasThinking:Boolean(exec?.live?.hasThinking||(lastNorm?.case==='plannerResponse'&&lastNorm.thinking)),
      hasResponse:Boolean(exec?.live?.hasResponse||(lastNorm?.case==='plannerResponse'&&lastNorm.text)),
      startedAtMs:lastNorm?.startedAtMs||lastNorm?.createdAtMs||0,
      progressSig:exec?.live?.progressSig||`${lastNorm?.stepIndex??-1}:${lastNorm?.status??0}:${normalizedSteps.length}`,
      errorText:String(exec?.live?.errorText||exec?.live?.genError||'').trim()
    };
    const catalog=buildMobileModelCatalog();
    const selModel=resolveSessionModelSelection(cascadeId,catalog,traj);
    const choices=buildMobileChoices(cascadeId,catalog,selModel,summary,globalPermission);
    const contextUsage=buildMobileContextUsage(agentState,cascadeId);
    const queueSnap=readMobileQueuedEntries(cascadeId,agentState);
    const queued=queueSnap.readable?queueSnap.entries.map(serializeMobileQueuedEntry):null;
    const rawDiffs=extractRawTrajectoryDiffs(agentState);
    const changes=buildMobileChangesList(cascadeId,rawDiffs);
    const runningBgTasks=await fetchMobileBackgroundTasksForCascade(svc,cascadeId);
    const tasks=buildMobileTasks(cascadeId,agentState,rawSteps,normalizedSteps,subagentList,runningBgTasks);
    let sliced=normalizedSteps;
    if(Number.isInteger(before)){
      sliced=sliced.filter(s=>s.stepIndex<before);
    }
    const totalBeforeWindow=sliced.length;
    if(Number.isInteger(windowSize)&&windowSize>0&&sliced.length>windowSize){
      sliced=sliced.slice(-windowSize);
    }
    const startOffset=totalBeforeWindow-sliced.length;
    return {
      ok:true,
      cascadeId,
      trajectoryId,
      status,
      live,
      totalSteps:normalizedSteps.length,
      startOffset,
      hasEarlier:startOffset>0,
      steps:sliced,
      pendingInteraction,
      pendingPlan,
      choices,
      contextUsage:contextUsage||null,
      queued,
      changes,
      tasks,
      subagents:subagentList
    };
  }
  function decodeMobileBase64(b64=''){
    const clean=String(b64||'').trim().replace(/^data:[^;,]+;base64,/i,'').replace(/\s+/g,'');
    if(!clean)return null;
    if(typeof atob==='function'){
      const bin=atob(clean);
      const out=new Uint8Array(bin.length);
      for(let i=0;i<bin.length;i++)out[i]=bin.charCodeAt(i);
      return out;
    }
    if(typeof Buffer==='function'){
      return new Uint8Array(Buffer.from(clean,'base64'));
    }
    return null;
  }
  function buildMobileMediaList(images){
    if(!Array.isArray(images)||!images.length)return [];
    const schemas=globalThis.__agyNativeBindings?.commonSchemas||(typeof I==='object'?I:null);
    const mediaSchema=schemas?.MediaSchema||null;
    const out=[];
    for(let i=0;i<images.length;i++){
      const img=images[i];
      if(!img||typeof img!=='object')continue;
      const mimeType=String(img.type||img.mimeType||'image/png').trim()||'image/png';
      const bytes=img.bytes instanceof Uint8Array?img.bytes:decodeMobileBase64(img.data||img.base64||'');
      if(!bytes||!bytes.length)continue;
      const ext=mimeType.split('/')[1]?.replace(/[^a-z0-9]/gi,'')||'png';
      const name=String(img.name||img.displayName||`image-${i+1}.${ext}`).trim();
      const init={mimeType,description:name,displayName:name,payload:{case:'inlineData',value:bytes}};
      out.push(mediaSchema&&typeof Wb==='function'?Wb(mediaSchema,init):init);
    }
    return out;
  }
  function resolveMobileMentionEntries(mentions,cascadeId){
    if(!Array.isArray(mentions)||!mentions.length)return [];
    const schemas=globalThis.__agyNativeBindings?.commonSchemas||(typeof I==='object'?I:null);
    const itemSchema=(typeof I==='object'&&I?.TextOrScopeItemSchema)||schemas?.TextOrScopeItemSchema||null;
    const csiSchema=schemas?.ContextScopeItemSchema||(typeof I==='object'&&I?.ContextScopeItemSchema)||null;
    const baseWsPath=fileUriToLocalPath(workspaceUri(cascadeId)||'').replace(/\\/g,'/').replace(/\/+$/,'');
    const seenUri=new Set();
    const out=[];
    for(const raw of mentions){
      const isObj=raw&&typeof raw==='object';
      const rawPath=String(isObj?(raw.uri||raw.path||''):raw||'').trim();
      if(!rawPath)continue;
      let uri='';
      if(/^file:\/\//i.test(rawPath))uri=rawPath;
      else if(/^\/|^[A-Za-z]:[\\/]/.test(rawPath))uri=localPathToFileUri(rawPath);
      else if(baseWsPath)uri=localPathToFileUri(`${baseWsPath}/${rawPath.replace(/^\/+/,'')}`);
      if(!uri||seenUri.has(uri))continue;
      seenUri.add(uri);
      const isDir=Boolean(isObj&&(raw.isDirectory||raw.kind==='directory'));
      const kind=isDir?'directory':'file';
      try{
        let csi=null;
        if(typeof Shd==='function'){
          csi=Shd(kind,uri);
        }else if(csiSchema&&typeof Wb==='function'){
          csi=Wb(csiSchema,{scopeItem:{case:kind,value:{absoluteUri:uri}}});
        }
        if(csi){
          const chunkInit={chunk:{case:'item',value:csi}};
          const item=itemSchema&&typeof Wb==='function'?Wb(itemSchema,chunkInit):chunkInit;
          const localPath=fileUriToLocalPath(uri);
          const normLocal=localPath.replace(/\\/g,'/');
          let relPath='';
          if(baseWsPath&&normLocal.startsWith(`${baseWsPath}/`)){
            relPath=normLocal.slice(baseWsPath.length+1);
          }
          const variants=[...new Set([rawPath,localPath,normLocal,relPath].filter(Boolean))];
          out.push({uri,localPath,relPath,rawPath,variants,item});
        }
      }catch{}
    }
    return out;
  }
  function buildMobileMessageItems(prompt,mentions,cascadeId,{mobileStyle=false}={}){
    const itemSchema=(typeof I==='object'&&I?.TextOrScopeItemSchema)||globalThis.__agyNativeBindings?.commonSchemas?.TextOrScopeItemSchema||null;
    const makeText=val=>{
      const init={chunk:{case:'text',value:val}};
      return itemSchema&&typeof Wb==='function'?Wb(itemSchema,init):init;
    };
    const entries=resolveMobileMentionEntries(mentions,cascadeId);
    const items=[];
    if(!prompt){
      for(const e of entries)items.push(e.item);
    }else if(!entries.length){
      items.push(makeText(prompt));
    }else{
      const tokens=[];
      for(const e of entries){
        for(const v of e.variants){
          tokens.push({token:`@"${v}"`,quoted:true,entry:e});
          tokens.push({token:`@${v}`,quoted:false,entry:e});
        }
      }
      tokens.sort((a,b)=>b.token.length-a.token.length);
      const consumed=new Set();
      const boundaryRe=/^$|[\s,.;:!?)\]}>'"，。；：！？】）]/;
      let cursor=0,lastEnd=0;
      while(cursor<prompt.length){
        const atIdx=prompt.indexOf('@',cursor);
        if(atIdx<0)break;
        let hit=null;
        for(const cand of tokens){
          if(!prompt.startsWith(cand.token,atIdx))continue;
          const end=atIdx+cand.token.length;
          if(!cand.quoted){
            const nextCh=prompt[end]||'';
            if(!boundaryRe.test(nextCh))continue;
          }
          hit={entry:cand.entry,start:atIdx,end};
          break;
        }
        if(hit){
          const before=prompt.slice(lastEnd,hit.start);
          if(before)items.push(makeText(before));
          if(!consumed.has(hit.entry.uri)||before.trim().length>0){
            items.push(hit.entry.item);
          }
          consumed.add(hit.entry.uri);
          lastEnd=hit.end;
          cursor=hit.end;
        }else{
          cursor=atIdx+1;
        }
      }
      const tail=prompt.slice(lastEnd);
      if(tail)items.push(makeText(tail));
      const remaining=entries.filter(e=>!consumed.has(e.uri));
      if(remaining.length){
        const lastItem=items[items.length-1];
        if(lastItem?.chunk?.case==='text'&&!/\s$/.test(String(lastItem.chunk.value||''))){
          items.push(makeText(' '));
        }
        for(const e of remaining)items.push(e.item);
      }
    }
    if(mobileStyle&&!/<system-reminder>/i.test(prompt)){
      const hintChunk=buildTailContextChunk(MOBILE_STYLE_REMINDER);
      if(hintChunk)items.push(hintChunk);
    }
    return {items,mentionCount:entries.length};
  }
  function applySelectedModelToCascadeConfig(cfg,cascadeId){
    if(!cfg||typeof cfg!=='object')return cfg;
    const ms=store()?.getState?.()?.modelSelection;
    const sel=ms?.byConversation?.[cascadeId]||ms?.default||null;
    const modelEnum=protoNum(sel?.model,0);
    const ctxWin=typeof sel?.contextWindow==='string'?sel.contextWindow:'';
    if(!modelEnum&&!ctxWin)return cfg;
    try{
      const next=(typeof tc==='function'&&typeof I==='object'&&I?.CascadeConfigSchema)?tc(I.CascadeConfigSchema,cfg):{...cfg};
      if(modelEnum>0){
        next.plannerConfig ||= (typeof Wb==='function'&&typeof I==='object'&&I?.CascadePlannerConfigSchema)?Wb(I.CascadePlannerConfigSchema,{}):{};
        next.plannerConfig.planModel=modelEnum;
        const schemas=globalThis.__agyNativeBindings?.commonSchemas||(typeof I==='object'?I:null);
        const moaInit={choice:{case:'model',value:modelEnum}};
        next.plannerConfig.requestedModel=(schemas?.ModelOrAliasSchema&&typeof Wb==='function')?Wb(schemas.ModelOrAliasSchema,moaInit):moaInit;
      }
      if(ctxWin){
        next.checkpointConfig=(typeof Wb==='function'&&typeof I==='object'&&I?.CheckpointConfigSchema)
          ?Wb(I.CheckpointConfigSchema,{...(next.checkpointConfig||{}),contextWindow:ctxWin})
          :{...(next.checkpointConfig||{}),contextWindow:ctxWin};
      }
      return next;
    }catch{return cfg;}
  }
  async function mobileSendMessage(cascadeId,{text='',images=[],mentions=[],now=false,mobileStyle=false}={}) {
    if(!validCascadeId(cascadeId))return {ok:false,cascadeId:String(cascadeId||''),error:'无效的会话 ID'};
    const prompt=String(text||'').trim();
    const hasImagesInput=Array.isArray(images)&&images.length>0;
    let mediaList=[];
    if(hasImagesInput){
      try{mediaList=buildMobileMediaList(images);}catch(err){
        return {ok:false,cascadeId,error:`图片附件解析失败: ${String(err?.message||err)}`};
      }
      if(!mediaList.length)return {ok:false,cascadeId,error:'图片附件数据为空或格式无效'};
    }
    if(!prompt&&!mediaList.length)return {ok:false,cascadeId,error:'消息内容不能为空'};
    if(now){
      await cancelInvocation(cascadeId);
      if(typeof setTimeout==='function')await new Promise(r=>setTimeout(r,120));
    }
    if(pendingEdit?.cascadeId===cascadeId)cancelEdit({restoreDraft:true});
    installRequestOverrides();
    const {items,mentionCount}=buildMobileMessageItems(prompt,mentions,cascadeId,{mobileStyle});
    const ctx=resolveMobileContexts(cascadeId,null,{strictChat:false});
    const sendRes=await sendMobileCascadeMessage(ctx,cascadeId,{
      items,
      media:mediaList,
      preferFallbackWithoutTemplate:true,
      unsupportedError:'当前窗口无法发送消息'
    });
    if(!sendRes.ok){
      return {ok:false,cascadeId,error:sendRes.error||'当前窗口无法发送消息'};
    }
    return {ok:true,cascadeId,imageCount:mediaList.length,mentionCount,interrupted:Boolean(now)};
  }
  function buildMobileInteractionProto(interactionCase,spec,stepVal,answer){
    const makeProto=(schemaName,init)=>{
      const schema=typeof I==='object'?I?.[schemaName]:null;
      return schema&&typeof Wb==='function'?Wb(schema,init):init;
    };
    const ans=answer&&typeof answer==='object'?answer:{};
    if(interactionCase==='askQuestion'){
      const cancelled=Boolean(ans.skipped||ans.cancelled);
      const specQuestions=Array.isArray(spec?.questions)?spec.questions:(Array.isArray(stepVal?.questions)?stepVal.questions:[]);
      const picks=Array.isArray(ans.picks)?ans.picks:null;
      const customResponses=Array.isArray(ans.responses)?ans.responses:null;
      const responses=specQuestions.map((q,idx)=>{
        const opts=Array.isArray(q?.options)?q.options:[];
        if(customResponses&&customResponses[idx]){
          const cr=customResponses[idx];
          return makeProto('AskQuestionEntrySchema',{
            question:String(q?.question||''),
            options:opts,
            isMultiSelect:Boolean(q?.isMultiSelect),
            selectedOptionIds:Array.isArray(cr.selectedOptionIds)?cr.selectedOptionIds.map(String):[],
            writeInResponse:String(cr.writeInResponse||''),
            skipped:Boolean(cr.skipped||cancelled)
          });
        }
        const picked=Array.isArray(picks?.[idx])?picks[idx].map(x=>String(x??'').trim()).filter(Boolean):[];
        const selectedOptionIds=[];
        const writeIns=[];
        for(const p of picked){
          const hit=opts.find(o=>String(o?.id||'')===p||String(o?.text||'')===p);
          if(hit&&hit.id)selectedOptionIds.push(String(hit.id));
          else if(hit&&hit.text)selectedOptionIds.push(String(hit.text));
          else writeIns.push(p);
        }
        return makeProto('AskQuestionEntrySchema',{
          question:String(q?.question||''),
          options:opts,
          isMultiSelect:Boolean(q?.isMultiSelect),
          selectedOptionIds,
          writeInResponse:writeIns.join(', '),
          skipped:cancelled||(!selectedOptionIds.length&&!writeIns.length&&Boolean(ans.skipEmpty))
        });
      });
      return {case:'askQuestion',value:makeProto('AskQuestionInteractionSchema',{responses,cancelled})};
    }
    const decision=String(ans.decision||'').trim();
    const decisionLower=decision.toLowerCase();
    const allow=decisionLower?!['deny','reject','cancel','no'].includes(decisionLower):ans.allow!==false;
    const isAlways=['allowalways','allow_always','always','allowsession','allow_session'].includes(decisionLower);
    const isOnce=['allowonce','allow_once','allow','once'].includes(decisionLower);
    const message=String(ans.message||ans.userDenyInstruction||'').trim();
    if(interactionCase==='permission'){
      let scope=0;
      if(allow){
        if(typeof ans.scope==='number')scope=ans.scope;
        else if(ans.scope==='global')scope=4;
        else if(ans.scope==='workspace')scope=3;
        else if(ans.scope==='project')scope=5;
        else if(ans.scope==='conversation'||decisionLower==='allowsession'||decisionLower==='allow_session')scope=2;
        else if(isOnce)scope=1;
        else if(isAlways){
          const filter=Array.isArray(spec?.approvalScopeFilter)?spec.approvalScopeFilter.map(s=>protoNum(s,0)):[];
          if(spec?.persistMatchesConversation)scope=2;
          else if(filter.length)scope=filter.find(s=>s===2||s===3||s===5||s===4)||1;
          else scope=2;
        }else scope=1;
      }
      const init={
        allow,
        scope,
        ...(!allow&&message?{userDenyInstruction:message}:{}),
        ...(typeof ans.editedTarget==='string'&&ans.editedTarget?{editedTarget:ans.editedTarget}:{})
      };
      if(allow&&isAlways&&spec?.suggestedPersistPattern&&protoNum(spec.persistSuggestionType,0)!==2){
        const grantsSchema=globalThis.__agyNativeBindings?.commonSchemas?.PermissionGrantsConfigSchema||null;
        const grantsInit={allow:[String(spec.suggestedPersistPattern)],deny:[],ask:[]};
        init.persistGrants=grantsSchema&&typeof Wb==='function'?Wb(grantsSchema,grantsInit):grantsInit;
      }
      return {case:'permission',value:makeProto('PermissionInteractionSchema',init)};
    }
    if(interactionCase==='runCommand'){
      const proposed=String(stepVal?.proposedCommandLine||stepVal?.commandLine||spec?.proposedCommandLine||'');
      const submitted=String(ans.editedCommand||ans.command||proposed);
      return {case:'runCommand',value:makeProto('CascadeRunCommandInteractionSchema',{confirm:allow,proposedCommandLine:proposed,submittedCommandLine:submitted})};
    }
    if(interactionCase==='filePermission'){
      const scope=allow?(isAlways?2:1):0;
      const uri=String(spec?.absolutePathUri||stepVal?.filePermissionRequest?.absolutePathUri||'');
      return {case:'filePermission',value:makeProto('FilePermissionInteractionSchema',{allow,scope,absolutePathUri:uri})};
    }
    if(interactionCase==='deploy'){
      return {case:'deploy',value:makeProto('CascadeDeployInteractionSchema',{cancel:!allow})};
    }
    if(interactionCase==='elicitation'){
      return {case:'elicitation',value:makeProto('ElicitationInteractionSchema',{action:allow?'accept':'decline',contentJson:String(ans.contentJson||message||'')})};
    }
    const confirmSchemaMap={
      mcp:'CascadeMcpInteractionSchema',
      approvalInteraction:'ApprovalInteractionSchema',
      sendCommandInput:'CascadeSendCommandInputInteractionSchema',
      readUrlContent:'CascadeReadUrlContentInteractionSchema',
      openBrowserUrl:'CascadeOpenBrowserUrlInteractionSchema',
      runExtensionCode:'CascadeRunExtensionCodeInteractionSchema',
      executeBrowserJavascript:'CascadeExecuteBrowserJavaScriptInteractionSchema',
      captureBrowserScreenshot:'CascadeCaptureBrowserScreenshotInteractionSchema',
      clickBrowserPixel:'CascadeClickBrowserPixelInteractionSchema',
      browserAction:'CascadeBrowserActionInteractionSchema',
      openBrowserSetup:'CascadeOpenBrowserSetupInteractionSchema',
      confirmBrowserSetup:'CascadeConfirmBrowserSetupInteractionSchema'
    };
    const schemaName=confirmSchemaMap[interactionCase];
    if(schemaName){
      return {case:interactionCase,value:makeProto(schemaName,{confirm:allow})};
    }
    return null;
  }
  async function mobileAnswerInteraction(cascadeId,{requestId='',answer=null}={}) {
    if(!validCascadeId(cascadeId))return {ok:false,error:'无效的会话 ID'};
    let svc=sendService;
    try{svc ||= service();}catch{}
    if(typeof svc?.handleCascadeUserInteraction!=='function'){
      return {ok:false,unsupported:true,error:'当前 Antigravity 客户端不支持回复交互审批'};
    }
    if(typeof svc?.getCascadeTrajectory!=='function'){
      return {ok:false,unsupported:true,error:'当前 Antigravity 客户端不支持读取会话轨迹'};
    }
    const data=await svc.getCascadeTrajectory({cascadeId});
    const traj=data?.trajectory||{};
    const trajectoryId=String(traj.trajectoryId||data?.trajectoryId||cascadeId);
    const agentState=resolveAgentProvider(cascadeId)?.getState?.()||null;
    const rawSteps=mergeLiveSliceSteps(Array.isArray(traj.steps)?traj.steps:[],agentState);
    let wantedStepIndex=null;
    const reqParts=String(requestId||'').split(':');
    if(reqParts.length>=2&&/^\d+$/.test(reqParts[1]))wantedStepIndex=Number(reqParts[1]);
    let targetStep=null,targetStepIndex=-1;
    if(wantedStepIndex!=null){
      targetStep=rawSteps.find((s,idx)=>stepNumericIndex(s,idx)===wantedStepIndex)||null;
      if(targetStep)targetStepIndex=wantedStepIndex;
    }
    if(!targetStep){
      for(let i=rawSteps.length-1;i>=0;i--){
        const st=rawSteps[i];
        if(st?.requestedInteraction?.interaction?.case&&(st.status===9||st.status==='WAITING')){
          targetStep=st;
          targetStepIndex=stepNumericIndex(st,i);
          break;
        }
      }
    }
    if(!targetStep||!targetStep.requestedInteraction?.interaction?.case){
      return {ok:false,notFound:true,error:'当前没有等待回复的交互请求'};
    }
    const req=targetStep.requestedInteraction.interaction;
    const interactionCase=String(req.case||'');
    const interactionOneof=buildMobileInteractionProto(interactionCase,req.value||{},targetStep.step?.value||{},answer);
    if(!interactionOneof){
      return {ok:false,unsupported:true,error:`不支持的交互类型: ${interactionCase}`};
    }
    const payloadInit={trajectoryId,stepIndex:targetStepIndex,interaction:interactionOneof};
    const interactionProto=(typeof I==='object'&&I?.CascadeUserInteractionSchema&&typeof Wb==='function')
      ?Wb(I.CascadeUserInteractionSchema,payloadInit)
      :payloadInit;
    const optCtx=providers(pageSource()).find(p=>typeof p.value?.applyOptimisticInteraction==='function')?.value||null;
    let optHandle=null;
    try{optHandle=optCtx?.applyOptimisticInteraction?.(cascadeId,targetStepIndex,trajectoryId)||null;}catch{}
    try{
      await svc.handleCascadeUserInteraction(cascadeId,interactionProto);
      return {ok:true,cascadeId,trajectoryId,stepIndex:targetStepIndex,interactionCase};
    }catch(err){
      try{optHandle?.dispose?.();}catch{}
      return {ok:false,error:String(err?.message||err||'交互回复失败')};
    }
  }
  async function mobileStartPlan(cascadeId,{artifactUri=''}={}) {
    if(!validCascadeId(cascadeId))return {ok:false,error:'无效的会话 ID'};
    const exec=executionState(cascadeId);
    const summary=store()?.getState?.()?.trajectorySummaries?.summaries?.[cascadeId]||null;
    const isWaiting=Boolean(exec?.live?.waiting||(exec?.waitingStepsCount||0)>0||(Array.isArray(summary?.waitingSteps)&&summary.waitingSteps.length>0));
    const isRunning=Boolean(!isWaiting&&isMobileMainSessionOwnRunning(summary,exec));
    if(isRunning)return {ok:false,busy:true,error:'当前会话仍在执行中'};
    let targetUri=String(artifactUri||'').trim();
    if(!targetUri){
      const session=await mobileReadSession(cascadeId);
      targetUri=String(session?.pendingPlan?.artifactUri||'').trim();
    }
    if(!targetUri)return {ok:false,notFound:true,error:'当前没有待确认的计划'};
    const candidates=typeof document!=='undefined'?[
      ...(document.querySelectorAll?.('.surface-composer-card,[data-testid="agent-input-box"],[data-testid="user-input-step"]')||[]),
      pageSource()
    ].filter(Boolean):[];
    for(const el of candidates){
      const list=providers(el);
      const chatCtx=list.find(p=>typeof p.value?.sendMessage==='function')?.value;
      if(!chatCtx)continue;
      const ctxCid=chatCtx.cascadeContext?.state?.conversationId
        ||list.find(p=>typeof p.value?.cascadeId==='string')?.value?.cascadeId
        ||'';
      if(ctxCid===cascadeId){
        const res=await chatCtx.sendMessage({type:3,cascadeId,approvedArtifactUri:targetUri});
        if(res&&res.status==='failed')return {ok:false,error:String(res.error?.message||res.error||'启动计划失败')};
        return {ok:true,cascadeId,artifactUri:targetUri};
      }
    }
    let svc=sendService;
    try{svc ||= service();}catch{}
    if(typeof svc?.sendUserCascadeMessage!=='function'){
      return {ok:false,unsupported:true,error:'当前 Antigravity 客户端不支持后台启动计划'};
    }
    const schemas=globalThis.__agyNativeBindings?.commonSchemas||(typeof I==='object'?I:null);
    const commentInit={artifactUri:targetUri,scope:{case:'fullFile',value:{}},approvalStatus:1,comment:''};
    const comment=schemas?.ArtifactCommentSchema&&typeof Wb==='function'?Wb(schemas.ArtifactCommentSchema,commentInit):commentInit;
    const tmpl=lastRequestTemplates.get(cascadeId)||latestRequestTemplate||null;
    const baseCfg=tmpl?.cascadeConfig||(typeof originalResolve==='function'?originalResolve():(typeof globalThis[hookNames.resolve]==='function'?globalThis[hookNames.resolve]():null));
    const cfg=baseCfg?applySelectedModelToCascadeConfig((typeof I==='object'&&I?.CascadeConfigSchema&&typeof Wb==='function')?Wb(I.CascadeConfigSchema,baseCfg):baseCfg,cascadeId):null;
    await svc.sendUserCascadeMessage({
      ...(tmpl?.metadata?{metadata:tmpl.metadata}:{}),
      ...(tmpl?.clientType!=null?{clientType:tmpl.clientType}:{}),
      ...(cfg?{cascadeConfig:cfg}:{}),
      cascadeId,
      items:[],
      media:[],
      artifactComments:[comment]
    });
    return {ok:true,cascadeId,artifactUri:targetUri};
  }
  async function mobileChoose(cascadeId,{kind='',option=''}={}) {
    const k=String(kind||'').trim().toLowerCase();
    const opt=String(option??'').trim();
    const st=store();
    const cid=validCascadeId(cascadeId)?cascadeId:'';
    if(k==='model'){
      if(!st?.dispatch)return {ok:false,unsupported:true,error:'当前客户端不支持切换模型'};
      const catalog=buildMobileModelCatalog();
      const target=findModelInCatalog(catalog,opt);
      if(!target||!target.enumValue)return {ok:false,error:`未找到可用模型: ${opt}`};
      st.dispatch({
        type:'modelSelection/modelPicked',
        payload:{...(cid?{conversationId:cid}:{}),model:target.enumValue}
      });
      return {ok:true,kind:'model',selected:target.modelId,label:target.label,enumValue:target.enumValue};
    }
    if(k==='effort'){
      if(!st?.dispatch)return {ok:false,unsupported:true,error:'当前客户端不支持切换思考强度'};
      const catalog=buildMobileModelCatalog();
      const cur=resolveSessionModelSelection(cid,catalog,null);
      const group=catalog.modelGroups.find(g=>g.id===cur.groupId);
      if(!group||!group.efforts.length)return {ok:false,unsupported:true,error:'当前模型不支持切换思考强度'};
      const lower=opt.toLowerCase();
      const match=group.efforts.find(e=>e.id.toLowerCase()===lower||e.label.toLowerCase()===lower);
      if(!match||!match.enumValue)return {ok:false,error:`不支持的思考强度: ${opt}`};
      st.dispatch({
        type:'modelSelection/modelPicked',
        payload:{...(cid?{conversationId:cid}:{}),model:match.enumValue}
      });
      return {ok:true,kind:'effort',selected:match.id,label:match.label,modelId:match.modelId,enumValue:match.enumValue};
    }
    if(k==='context'){
      const catalog=buildMobileModelCatalog();
      const cur=resolveSessionModelSelection(cid,catalog,null);
      const ctxOpts=Array.isArray(cur.contextWindowOptions)?cur.contextWindowOptions:[];
      const match=ctxOpts.find(c=>c.id.toLowerCase()===opt.toLowerCase()||c.label.toLowerCase()===opt.toLowerCase());
      if(match&&st?.dispatch&&cur.enumValue){
        st.dispatch({
          type:'modelSelection/modelPicked',
          payload:{...(cid?{conversationId:cid}:{}),model:cur.enumValue,contextWindow:match.id}
        });
        return {ok:true,kind:'context',selected:match.id,label:match.label};
      }
      const numVal=Number(opt);
      if([0,256000,500000,524288,1000000].includes(numVal)){
        setContextLimit(numVal);
        return {ok:true,kind:'context',selected:String(numVal),label:numVal?`${Math.round(numVal/1000)}k`:'Default'};
      }
      return {ok:false,unsupported:true,error:'当前模型不支持切换上下文窗口'};
    }
    if(k==='permission'){
      const presetEnum=MOBILE_PERMISSION_ID_TO_ENUM[opt.toLowerCase()];
      if(presetEnum===undefined)return {ok:false,error:`不支持的权限预设: ${opt}`};
      const canonicalId=MOBILE_PERMISSION_ENUM_TO_ID[presetEnum]||(presetEnum===0?readGlobalPermissionSync():opt);
      const convScoped=isConversationScopedPermissionsEnabled();
      const pref=settingsPrefStore();
      let svc=sendService;
      try{svc ||= service();}catch{}
      if(cid&&(convScoped||(typeof pref?.setPrefValues!=='function'&&typeof svc?.updatePermissionSettings!=='function'))){
        const summary=st?.getState?.()?.trajectorySummaries?.summaries?.[cid]||null;
        const pid=summary?.trajectoryMetadata?.projectId||summary?.projectId||conversationProjectId(cid);
        const inherited=readProjectPermissionOverride(pid)||readGlobalPermissionSync();
        const annEnum=(presetEnum>0&&canonicalId===inherited)?0:presetEnum;
        await updateConversationAnnotations([cid],{permissionPreset:annEnum});
        return {ok:true,kind:'permission',selected:canonicalId,enumValue:presetEnum,scope:'conversation'};
      }
      let wroteGlobal=false;
      if(presetEnum>0&&typeof pref?.setPrefValues==='function'){
        await pref.setPrefValues(buildPrefPatchForPermission(presetEnum));
        wroteGlobal=true;
      }
      if(presetEnum>0&&typeof svc?.updatePermissionSettings==='function'){
        try{
          await svc.updatePermissionSettings({preset:presetEnum});
          wroteGlobal=true;
        }catch(err){
          if(!wroteGlobal)throw err;
        }
      }
      if(!wroteGlobal){
        if(cid){
          await updateConversationAnnotations([cid],{permissionPreset:presetEnum});
          return {ok:true,kind:'permission',selected:canonicalId,enumValue:presetEnum,scope:'conversation'};
        }
        return {ok:false,unsupported:true,error:'当前客户端不支持更新全局权限预设'};
      }
      cachedGlobalPermissionPreset=canonicalId||cachedGlobalPermissionPreset;
      cachedGlobalPermissionFetchedAt=Date.now();
      return {ok:true,kind:'permission',selected:cachedGlobalPermissionPreset||canonicalId,enumValue:presetEnum,scope:'global'};
    }
    if(k==='mode'){
      if(!cid)return {ok:false,error:'缺少有效的会话 ID'};
      const lower=opt.toLowerCase();
      if(!['agent','default','fast','plan','plan_execute'].includes(lower)){
        return {ok:false,unsupported:true,error:`不支持的模式: ${opt}`};
      }
      const planExecute=lower==='plan'||lower==='plan_execute';
      await updateConversationAnnotations([cid],{planExecute});
      return {ok:true,kind:'mode',selected:planExecute?'plan':'agent'};
    }
    return {ok:false,unsupported:true,error:`不支持的切换类型: ${k}`};
  }
  async function mobileMutateSession(cascadeId,action,payload={}) {
    const act=String(action||'').trim();
    const p=payload&&typeof payload==='object'?payload:{};
    if(act==='pinProject'){
      const projectId=String(p.projectId||cascadeId||'').trim();
      if(!projectId)return {ok:false,error:'项目 ID 无效'};
      const pinned=p.pinned!==false;
      const storage=providers(pageSource()).map(x=>x.value?.core?.storageService).find(s=>typeof s?.get==='function'&&typeof s?.store==='function')||null;
      if(!storage)return {ok:false,unsupported:true,error:'当前客户端不支持项目置顶存储'};
      const raw=persistedSidebarValue('pinnedProjectIds');
      const cur=Array.isArray(raw)?raw.filter(x=>typeof x==='string'):[];
      const next=pinned?(cur.includes(projectId)?cur:[...cur,projectId]):cur.filter(id=>id!==projectId);
      await Promise.resolve(storage.store('pinnedProjectIds',JSON.stringify(next)));
      refreshSidebarList();
      return {ok:true,action:'pinProject',projectId,pinned};
    }
    if(!validCascadeId(cascadeId))return {ok:false,error:'会话 ID 无效'};
    if(act==='rename'){
      const title=String(p.title||'').trim();
      if(!title)return {ok:false,error:'标题不能为空'};
      await updateConversationAnnotations([cascadeId],{title});
      return {ok:true,action:'rename',cascadeId,title};
    }
    if(act==='pin'){
      const pinned=p.pinned!==false;
      const summary=store()?.getState?.()?.trajectorySummaries?.summaries?.[cascadeId];
      const hasGroup=Boolean(summary?.annotations?.conversationGroupId);
      const patch=pinned&&hasGroup?{pinned:true,conversationGroupId:''}:{pinned};
      await updateConversationAnnotations([cascadeId],patch);
      return {ok:true,action:'pin',cascadeId,pinned};
    }
    if(act==='archive'){
      const archived=p.archived!==false;
      const snap=btwSubtreeEnabled?btwTreeSnapshot():{parentByChild:{}};
      if(snap.parentByChild?.[cascadeId]||btwArchivedSet.has(cascadeId)){
        await archiveBtwConversation(cascadeId,archived);
        return {ok:true,action:'archive',cascadeId,archived};
      }
      await updateConversationAnnotations([cascadeId],{archived});
      return {ok:true,action:'archive',cascadeId,archived};
    }
    if(act==='delete'){
      const res=await deleteConversations([cascadeId]);
      return {ok:Boolean(res?.ok),action:'delete',cascadeId,deletedCount:res?.deletedCount||0};
    }
    return {ok:false,unsupported:true,error:`不支持的会话操作: ${act}`};
  }
  let cachedMobileStepDecoder=null;
  function resolveMobileStepDecoder(){
    if(cachedMobileStepDecoder)return cachedMobileStepDecoder;
    const out={stepSchema:null,fromBinary:null,agentMessageDecoder:null};
    try{
      const bindings=globalThis.__agyNativeBindings||{};
      if(bindings.I?.StepSchema)out.stepSchema=bindings.I.StepSchema;
      const keys=Object.getOwnPropertyNames(globalThis);
      for(let i=0;i<keys.length;i++){
        const k=keys[i];
        if(k==='window'||k==='self'||k==='top'||k==='parent'||k==='frames'||k==='globalThis')continue;
        let v;
        try{v=globalThis[k];}catch{continue;}
        if(!v)continue;
        const t=typeof v;
        if(t==='object'){
          if(!out.stepSchema){
            try{
              const matchStep=s=>Boolean(s&&typeof s.typeName==='string'&&Array.isArray(s.fields)&&(s.typeName==='gemini_coder.Step'||s.typeName==='exa.gemini_coder_proto.Step'||s.typeName==='exa.cortex_pb.CortexStep'));
              if(matchStep(v))out.stepSchema=v;
              else if(matchStep(v.StepSchema))out.stepSchema=v.StepSchema;
            }catch{}
          }
        }else if(t==='function'){
          if(!out.fromBinary||!out.agentMessageDecoder){
            let src='';
            try{src=Function.prototype.toString.call(v);}catch{continue;}
            if(src.length>0&&src.length<600){
              if(!out.fromBinary&&src.length<260&&src.includes('.byteLength')&&src.includes('.message')&&src.includes('new ')){
                out.fromBinary=v;
              }else if(!out.agentMessageDecoder&&src.includes('stepPayload')&&src.includes('StepSchema')&&src.includes('userInput')){
                out.agentMessageDecoder=v;
              }
            }
          }
        }
        if(out.stepSchema&&out.fromBinary&&out.agentMessageDecoder)break;
      }
    }catch{}
    cachedMobileStepDecoder=out;
    return out;
  }
  function decodeAgentMessageStep(msg){
    if(!msg||typeof msg!=='object')return null;
    if(msg.step&&typeof msg.step==='object'&&Array.isArray(msg.step.items)){
      return {step:msg.step,metadata:msg.metadata||null};
    }
    const payload=msg.payload;
    if(payload?.case==='content'){
      const text=String(payload.value||'');
      return {step:{items:[{chunk:{case:'text',value:text}}],media:[],tags:[]},metadata:null};
    }
    if(payload?.case!=='stepPayload')return null;
    const rawVal=payload.value;
    if(rawVal&&typeof rawVal==='object'&&!(rawVal instanceof Uint8Array)){
      if(rawVal.step?.case==='userInput')return {step:rawVal.step.value,metadata:rawVal.metadata||null};
      if(Array.isArray(rawVal.items))return {step:rawVal,metadata:msg.metadata||null};
      return null;
    }
    if(!(rawVal instanceof Uint8Array)||!rawVal.length)return null;
    const dec=resolveMobileStepDecoder();
    if(dec.fromBinary&&dec.stepSchema){
      try{
        const decoded=dec.fromBinary(dec.stepSchema,rawVal);
        if(decoded?.step?.case==='userInput'){
          return {step:decoded.step.value,metadata:decoded.metadata||null};
        }
      }catch{}
    }
    if(dec.agentMessageDecoder){
      try{
        const userStep=dec.agentMessageDecoder(msg);
        if(userStep&&typeof userStep==='object')return {step:userStep,metadata:null};
      }catch{}
    }
    return null;
  }
  async function fetchTransientAgentState(svc,cascadeId,timeoutMs=350){
    if(disposed||!cascadeId||typeof svc?.createAgentStateProviderForConvo!=='function')return null;
    let provider=null,sub=null,timer=null;
    try{
      provider=svc.createAgentStateProviderForConvo(cascadeId);
      if(!provider||typeof provider.getState!=='function')return null;
      const isPopulated=st=>Boolean(
        st&&(
          st.contextWindowUsage
          ||(Array.isArray(st.trajectorySlice?.stepsInSlice)&&st.trajectorySlice.stepsInSlice.length>0)
          ||(Array.isArray(st.pendingAgentMessages)&&st.pendingAgentMessages.length>0)
          ||(protoNum(st.status,0)>0)
        )
      );
      const initial=provider.getState();
      if(isPopulated(initial))return initial;
      await new Promise(resolve=>{
        let done=false;
        const finish=()=>{if(done)return;done=true;if(timer){clearTimeout(timer);timer=null;}resolve();};
        try{
          if(typeof provider.onDidChange==='function'){
            sub=provider.onDidChange(()=>{
              try{if(isPopulated(provider.getState()))finish();}catch{}
            });
          }
        }catch{}
        timer=setTimeout(finish,timeoutMs);
      });
      return provider.getState?.()||null;
    }catch{
      return null;
    }finally{
      if(timer)clearTimeout(timer);
      try{typeof sub==='function'?sub():sub?.dispose?.();}catch{}
      try{provider?.dispose?.();}catch{}
    }
  }
  function buildMobileContextUsage(agentState,cascadeId){
    const raw=agentState&&(!agentState.conversationId||agentState.conversationId===cascadeId)
      ?agentState.contextWindowUsage
      :null;
    const base=raw||liveContextUsage(cascadeId);
    if(!base)return null;
    const used=protoNum(base.estimatedTokensUsed,-1);
    const maxTokens=protoNum(base.maxContextTokens,0);
    if(used<0||maxTokens<=0)return null;
    const tokenGroups=(Array.isArray(base.tokenGroups)?base.tokenGroups:[])
      .filter(g=>typeof g?.name==='string'&&g.name.trim()&&protoNum(g.numTokens,-1)>=0)
      .map(g=>({
        name:g.name.trim(),
        type:protoNum(g.type,0),
        source:protoNum(g.source,0),
        numTokens:protoNum(g.numTokens,0)
      }));
    let compactAt=null;
    if(contextLimit>0){
      compactAt=contextLimit;
    }else{
      const cc=lastRequestTemplates.get(cascadeId)?.cascadeConfig?.checkpointConfig
        ||latestRequestTemplate?.cascadeConfig?.checkpointConfig
        ||null;
      const threshold=protoNum(cc?.tokenThreshold,0)||protoNum(cc?.maxTokenLimit,0);
      if(threshold>0)compactAt=threshold;
    }
    const compactedAtStepIndices=(Array.isArray(agentState?.compactedAtStepIndices)?agentState.compactedAtStepIndices:[])
      .map(n=>protoNum(n,-1))
      .filter(n=>n>=0);
    return {
      estimatedTokensUsed:used,
      maxContextTokens:maxTokens,
      compactAt,
      estimatedAfterCompaction:Boolean(base.estimatedAfterCompaction),
      compactedAtStepIndices,
      tokenGroups
    };
  }
  function findMountedQueuedCard(cascadeId){
    if(typeof document==='undefined'||typeof document.querySelectorAll!=='function')return null;
    const cards=document.querySelectorAll('[data-testid="queued-messages-card"]');
    for(const card of cards){
      const st=queuedCardState(card);
      if(st&&st.cascadeId===cascadeId)return {card,state:st};
    }
    return null;
  }
  function readMobileQueuedEntries(cascadeId,agentState){
    const pendingList=Array.isArray(agentState?.pendingAgentMessages)?agentState.pendingAgentMessages:null;
    const byId=new Map();
    if(pendingList){
      for(const msg of pendingList){
        if(msg?.id)byId.set(String(msg.id),msg);
      }
    }
    const mounted=findMountedQueuedCard(cascadeId);
    if(mounted&&Array.isArray(mounted.state.entries)){
      const entries=[];
      for(const item of mounted.state.entries){
        const msgId=String(item?.msgId||'');
        if(!msgId)continue;
        const step=item?.step||{};
        if(Array.isArray(step.tags)&&step.tags.includes('rewind_request'))continue;
        const rawMsg=byId.get(msgId)||null;
        if(rawMsg?.hideFromUser)continue;
        entries.push({
          msgId,
          step,
          metadata:item?.metadata||null,
          deliveryStrategy:item?.deliveryStrategy!=null?protoNum(item.deliveryStrategy,0):protoNum(rawMsg?.deliveryStrategy,0),
          sentAt:protoTimestampMs(rawMsg?.timestamp)||protoTimestampMs(item?.metadata?.createdAt)||0
        });
      }
      return {readable:true,card:mounted.card,entries};
    }
    if(pendingList){
      const entries=[];
      for(const msg of pendingList){
        if(!msg||msg.hideFromUser)continue;
        const msgId=String(msg.id||'');
        if(!msgId)continue;
        const decoded=decodeAgentMessageStep(msg);
        if(!decoded?.step)continue;
        const step=decoded.step;
        if(Array.isArray(step.tags)&&step.tags.includes('rewind_request'))continue;
        entries.push({
          msgId,
          step,
          metadata:decoded.metadata||null,
          deliveryStrategy:protoNum(msg.deliveryStrategy,0),
          sentAt:protoTimestampMs(msg.timestamp)||protoTimestampMs(decoded.metadata?.createdAt)||0
        });
      }
      return {readable:true,card:null,entries};
    }
    return {readable:false,card:null,entries:[]};
  }
  function serializeMobileQueuedEntry(entry){
    const step=entry?.step||{};
    const items=Array.isArray(step.items)?step.items:[];
    const text=extractItemsPlainText(items);
    const mentions=[];
    for(const it of items){
      const sc=it?.chunk?.case==='item'?it.chunk.value?.scopeItem:null;
      if(sc&&(sc.case==='file'||sc.case==='directory')&&sc.value?.absoluteUri){
        mentions.push({kind:sc.case,uri:String(sc.value.absoluteUri),path:fileUriToLocalPath(sc.value.absoluteUri)});
      }
    }
    const images=(Array.isArray(step.media)?step.media:[]).map(m=>({
      mimeType:String(m?.mimeType||''),
      displayName:String(m?.displayName||m?.description||''),
      uri:String(m?.uri||''),
      sizeBytes:protoNum(m?.intrinsicMetadata?.sizeBytes,m?.payload?.case==='inlineData'?(m.payload.value?.length||0):0)
    })).filter(m=>m.mimeType||m.uri||m.displayName);
    return {
      id:String(entry?.msgId||''),
      text,
      images,
      mentions,
      sentAt:protoNum(entry?.sentAt,0),
      deliveryStrategy:protoNum(entry?.deliveryStrategy,0),
      clientMessageId:String(step.clientMessageId||'')
    };
  }
  function resolveMobileContexts(cascadeId,card=null,{strictChat=true}={}){
    const seen=new Set();
    const roots=[];
    const addRoot=el=>{if(el&&!seen.has(el)){seen.add(el);roots.push(el);}};
    addRoot(card);
    if(typeof document!=='undefined'&&typeof document.querySelectorAll==='function'){
      for(const el of document.querySelectorAll('.surface-composer-card,[data-testid="agent-input-box"],[data-testid="user-input-step"]'))addRoot(el);
    }
    addRoot(pageSource());
    let matchedChat=null,fallbackChat=null,opt=null,svcFromProv=null;
    const isChat=v=>typeof v?.sendMessage==='function'&&(!strictChat||Boolean(v.stepHandler||v.inputBoxRef||v.cascadeContext));
    for(const el of roots){
      const list=providers(el);
      if(!opt){
        opt=list.find(p=>typeof p.value?.applyOptimisticRemoveQueuedMessage==='function'&&typeof p.value?.resolveAgentMsgId==='function'&&typeof p.value?.cancelUnsentQueuedMessage==='function')?.value||null;
      }
      if(!svcFromProv){
        svcFromProv=list.find(p=>typeof p.value?.deleteAgentMessage==='function'||typeof p.value?.getRevertPreview==='function')?.value||null;
      }
      const chat=list.find(p=>isChat(p.value))?.value||null;
      if(chat){
        const ctxCid=chat.cascadeContext?.state?.conversationId
          ||list.find(p=>typeof p.value?.cascadeId==='string')?.value?.cascadeId
          ||'';
        if(ctxCid===cascadeId&&!matchedChat)matchedChat=chat;
        if(!fallbackChat&&!isNestedComposer(el))fallbackChat=chat;
      }
    }
    let svc=svcFromProv||sendService;
    try{svc ||= service();}catch{}
    return {matchedChat,fallbackChat,opt,svc};
  }
  function resolveMobileCascadeConfigForSend(cascadeId){
    const tmpl=lastRequestTemplates.get(cascadeId)||latestRequestTemplate||null;
    try{
      const base=tmpl?.cascadeConfig||(typeof originalResolve==='function'?originalResolve():(typeof globalThis[hookNames.resolve]==='function'?globalThis[hookNames.resolve]():null));
      if(!base)return {tmpl,cfg:null};
      const wrapped=(typeof I==='object'&&I?.CascadeConfigSchema&&typeof Wb==='function')?Wb(I.CascadeConfigSchema,base):base;
      return {tmpl,cfg:applySelectedModelToCascadeConfig(wrapped,cascadeId)};
    }catch{
      return {tmpl,cfg:tmpl?.cascadeConfig||null};
    }
  }
  async function sendMobileCascadeMessage(ctx,cascadeId,{
    items=[],
    media=[],
    commentOverrides=null,
    deliveryStrategy,
    tags=null,
    source='',
    resend='',
    bypassHooks=false,
    preferFallbackWithoutTemplate=false,
    unsupportedError='当前窗口无法发送消息'
  }={}){
    const chatPayload={
      type:1,
      cascadeId,
      items,
      media,
      ...(source?{source}:{}),
      ...(resend?{resend}:{}),
      ...(commentOverrides?{commentOverrides}:{}),
      ...(deliveryStrategy!=null?{deliveryStrategy}:{}),
      ...(Array.isArray(tags)&&tags.length?{tags:[...tags]}:{})
    };
    const sendViaChat=async chat=>{
      const res=await chat.sendMessage(chatPayload);
      if(res&&typeof res==='object'&&res.status&&res.status!=='sent'){
        return {ok:false,error:String(res.error?.message||res.status)};
      }
      return {ok:true};
    };
    const bypass=Boolean(bypassHooks&&!keepAliveSendingCid);
    if(bypass)keepAliveSendingCid=cascadeId;
    try{
      if(ctx.matchedChat)return await sendViaChat(ctx.matchedChat);
      const {tmpl,cfg}=resolveMobileCascadeConfigForSend(cascadeId);
      if(preferFallbackWithoutTemplate&&ctx.fallbackChat&&!tmpl?.cascadeConfig&&!tmpl?.metadata){
        return await sendViaChat(ctx.fallbackChat);
      }
      if(typeof ctx.svc?.sendUserCascadeMessage==='function'){
        const rpcPayload={
          ...(tmpl?.metadata?{metadata:tmpl.metadata}:{}),
          ...(tmpl?.clientType!=null?{clientType:tmpl.clientType}:{}),
          ...(cfg?{cascadeConfig:cfg}:{}),
          cascadeId,
          items,
          ...(media.length?{media}:{}),
          ...(commentOverrides?.artifactComments?.length?{artifactComments:commentOverrides.artifactComments}:{}),
          ...(commentOverrides?.fileDiffComments?.length?{fileDiffComments:commentOverrides.fileDiffComments}:{}),
          ...(commentOverrides?.fileComments?.length?{fileComments:commentOverrides.fileComments}:{}),
          ...(deliveryStrategy!=null?{deliveryStrategy}:{}),
          ...(Array.isArray(tags)&&tags.length?{tags:[...tags]}:{})
        };
        if(!preferFallbackWithoutTemplate||rpcPayload.metadata||rpcPayload.cascadeConfig||!ctx.fallbackChat){
          await ctx.svc.sendUserCascadeMessage(rpcPayload);
          return {ok:true};
        }
      }
      if(ctx.fallbackChat)return await sendViaChat(ctx.fallbackChat);
      return {ok:false,unsupported:true,error:unsupportedError};
    }catch(error){
      return {ok:false,error:String(error?.message||error)};
    }finally{
      if(bypass)keepAliveSendingCid='';
    }
  }
  async function deleteMobileQueuedEntry(ctx,cascadeId,entry){
    if(ctx.opt&&typeof ctx.svc?.deleteAgentMessage==='function'){
      return removeQueuedEntry({opt:ctx.opt,svc:ctx.svc},cascadeId,entry);
    }
    if(typeof ctx.svc?.deleteAgentMessage==='function'){
      if(String(entry?.msgId||'').startsWith('opt-')){
        return {ok:false,reason:'not_synced',error:'排队消息尚未同步到服务端'};
      }
      try{
        await ctx.svc.deleteAgentMessage({messageId:entry.msgId,recipient:cascadeId});
        return {ok:true};
      }catch(error){
        return {ok:false,reason:'delete_failed',error:String(error?.message||error)};
      }
    }
    return {ok:false,unsupported:true,reason:'unsupported',error:'当前 Antigravity 客户端不支持删除排队消息'};
  }
  async function dispatchMobileQueuedEntry(ctx,cascadeId,entry,{sendNow=false}={}){
    const step=entry?.step||{};
    return sendMobileCascadeMessage(ctx,cascadeId,{
      items:Array.isArray(step.items)?step.items:[],
      media:Array.isArray(step.media)?step.media:[],
      commentOverrides:{
        artifactComments:Array.isArray(step.artifactComments)?step.artifactComments:[],
        fileDiffComments:Array.isArray(step.fileDiffComments)?step.fileDiffComments:[],
        fileComments:Array.isArray(step.fileComments)?step.fileComments:[]
      },
      deliveryStrategy:sendNow
        ?1
        :(entry?.deliveryStrategy!=null&&entry.deliveryStrategy>0?entry.deliveryStrategy:undefined),
      tags:Array.isArray(step.tags)&&step.tags.length?step.tags:null,
      source:'inlineCard',
      resend:sendNow?'send-now':'reorder',
      bypassHooks:true,
      unsupportedError:'当前窗口无法重新发送排队消息'
    });
  }
  function queuedEntryText(entry){
    try{return String(extractItemsPlainText(entry?.step?.items)||'').slice(0,200);}catch{return '';}
  }
  async function enqueueEntriesWithRetry(entries,enqueueEntry){
    const lost=[];
    for(const entry of entries){
      // Retry in place so a transient error cannot put this message behind the following ones.
      if(!(await enqueueEntry(entry)).ok && !(await enqueueEntry(entry)).ok)lost.push(entry);
    }
    return lost;
  }
  async function reorderQueuedEntriesCore({entries,from,to,removeEntry,enqueueEntry}){
    const low=Math.min(from,to);
    const order=entries.slice();
    order.splice(to,0,order.splice(from,1)[0]);
    const tail=entries.slice(low);
    const next=order.slice(low);
    const removed=[];
    // Remove from the end so that a failure leaves the untouched head in place and the tail restorable in order.
    for(let index=tail.length-1;index>=0;index--){
      const res=await removeEntry(tail[index]);
      if(!res.ok){
        const lost=await enqueueEntriesWithRetry(removed.slice().reverse(),enqueueEntry);
        return {ok:false,reason:res.reason||'delete_failed',error:res.error||'',restored:lost.length===0,lost:lost.length,lostText:lost.map(queuedEntryText)};
      }
      removed.push(tail[index]);
    }
    const lost=await enqueueEntriesWithRetry(next,enqueueEntry);
    return lost.length
      ?{ok:false,reason:'send_failed',restored:false,lost:lost.length,lostText:lost.map(queuedEntryText)}
      :{ok:true,from,to};
  }
  async function mobileManageQueue(cascadeId,action,payload={}){
    if(disposed)return {ok:false,unsupported:true,error:'适配器已卸载'};
    if(!validCascadeId(cascadeId))return {ok:false,error:'无效的会话 ID'};
    const act=String(action||'').trim();
    const p=payload&&typeof payload==='object'?payload:{};
    if(!['cancelQueued','sendQueuedNow','moveQueued'].includes(act)){
      return {ok:false,unsupported:true,error:`不支持的队列操作: ${act}`};
    }
    if(queueReorderBusy.has(cascadeId)){
      return {ok:false,busy:true,reason:'busy',cascadeId,error:'排队消息正在更新，请稍后重试'};
    }
    queueReorderBusy.add(cascadeId);
    try{
      let svc=sendService;
      try{svc ||= service();}catch{}
      let agentState=resolveAgentProvider(cascadeId)?.getState?.()||null;
      if(!agentState)agentState=await fetchTransientAgentState(svc,cascadeId);
      const snap=readMobileQueuedEntries(cascadeId,agentState);
      const ctx=resolveMobileContexts(cascadeId,snap.card);
      const canDelete=Boolean(typeof ctx.svc?.deleteAgentMessage==='function'||ctx.opt);
      const canSend=Boolean(ctx.matchedChat||typeof ctx.svc?.sendUserCascadeMessage==='function'||ctx.fallbackChat);
      if(act==='cancelQueued'){
        const id=String(p.id||'').trim();
        if(!id)return {ok:false,cancelled:false,cascadeId,error:'缺少排队消息 ID'};
        if(!canDelete)return {ok:false,unsupported:true,cancelled:false,cascadeId,id,error:'当前 Antigravity 客户端不支持取消排队消息'};
        const entry=snap.entries.find(e=>e.msgId===id)||null;
        if(snap.readable&&!entry){
          return {ok:false,notFound:true,cancelled:false,cascadeId,id,error:'未找到对应的排队消息'};
        }
        const res=await deleteMobileQueuedEntry(ctx,cascadeId,entry||{msgId:id});
        if(!res.ok){
          return {
            ok:false,
            cancelled:false,
            cascadeId,
            id,
            ...(res.unsupported?{unsupported:true}:{}),
            ...(res.reason==='busy'?{busy:true}:{}),
            error:res.error||res.reason||'取消排队消息失败'
          };
        }
        return {ok:true,cancelled:true,cascadeId,id};
      }
      if(act==='sendQueuedNow'){
        const id=String(p.id||'').trim();
        if(!id)return {ok:false,sent:false,cascadeId,error:'缺少排队消息 ID'};
        if(!snap.readable)return {ok:false,unsupported:true,sent:false,cascadeId,id,error:'当前无法读取该会话的排队消息'};
        if(!canDelete||!canSend)return {ok:false,unsupported:true,sent:false,cascadeId,id,error:'当前 Antigravity 客户端不支持立即发送排队消息'};
        const entry=snap.entries.find(e=>e.msgId===id)||null;
        if(!entry)return {ok:false,notFound:true,sent:false,cascadeId,id,error:'未找到对应的排队消息'};
        const delRes=await deleteMobileQueuedEntry(ctx,cascadeId,entry);
        if(!delRes.ok){
          return {
            ok:false,
            sent:false,
            cascadeId,
            id,
            ...(delRes.unsupported?{unsupported:true}:{}),
            ...(delRes.reason==='busy'?{busy:true}:{}),
            error:delRes.error||delRes.reason||'移除排队消息失败'
          };
        }
        const exec=executionState(cascadeId);
        const summary=store()?.getState?.()?.trajectorySummaries?.summaries?.[cascadeId]||null;
        const isBusy=isMobileMainSessionOwnRunning(summary,exec);
        if(isBusy){
          await cancelInvocation(cascadeId);
          if(typeof setTimeout==='function')await new Promise(r=>setTimeout(r,120));
        }
        const sendRes=await dispatchMobileQueuedEntry(ctx,cascadeId,entry,{sendNow:true});
        if(!sendRes.ok){
          const restoreRes=await dispatchMobileQueuedEntry(ctx,cascadeId,entry,{sendNow:false});
          return {
            ok:false,
            sent:false,
            cascadeId,
            id,
            restored:Boolean(restoreRes.ok),
            error:sendRes.error||'立即发送排队消息失败'
          };
        }
        return {ok:true,sent:true,cascadeId,id};
      }
      // moveQueued
      if(!snap.readable)return {ok:false,unsupported:true,cascadeId,error:'当前无法读取该会话的排队消息'};
      if(!canDelete||!canSend)return {ok:false,unsupported:true,cascadeId,error:'当前 Antigravity 客户端不支持调整排队顺序'};
      const count=snap.entries.length;
      let from=-1;
      if(p.id!=null&&String(p.id).trim()){
        const id=String(p.id).trim();
        from=snap.entries.findIndex(e=>e.msgId===id);
        if(from<0)return {ok:false,notFound:true,cascadeId,id,error:'未找到对应的排队消息'};
      }else if(Number.isInteger(p.from)){
        from=p.from;
      }
      const to=Number.isInteger(p.index)?p.index:(Number.isInteger(p.to)?p.to:-1);
      if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<0||from>=count||to>=count){
        return {ok:false,reason:'invalid',cascadeId,error:'排队调整位置无效'};
      }
      if(from===to)return {ok:true,noop:true,cascadeId,from,to};
      const moveRes=await reorderQueuedEntriesCore({
        entries:snap.entries,
        from,
        to,
        removeEntry:entry=>deleteMobileQueuedEntry(ctx,cascadeId,entry),
        enqueueEntry:entry=>dispatchMobileQueuedEntry(ctx,cascadeId,entry)
      });
      if(!moveRes.ok){
        return {
          ...moveRes,
          cascadeId,
          ...(moveRes.reason==='busy'?{busy:true}:{}),
          error:moveRes.error||(moveRes.reason==='send_failed'?'部分排队消息重排后回写失败':moveRes.reason||'排队消息重排失败')
        };
      }
      return {ok:true,cascadeId,from,to};
    }finally{
      queueReorderBusy.delete(cascadeId);
    }
  }
  async function mobileRewindPlan(cascadeId,stepIndex){
    if(disposed)return {ok:false,unsupported:true,error:'适配器已卸载'};
    if(!validCascadeId(cascadeId))return {ok:false,error:'无效的会话 ID'};
    if(!Number.isInteger(stepIndex)||stepIndex<0)return {ok:false,error:'无效的步骤索引'};
    const revertToStepIndex=stepIndex-1;
    const ctx=resolveMobileContexts(cascadeId);
    const hasHandlerPreview=typeof ctx.matchedChat?.stepHandler?.getRevertPreviews==='function';
    const hasSvcPreview=typeof ctx.svc?.getRevertPreview==='function';
    if(!hasHandlerPreview&&!hasSvcPreview){
      return {ok:false,unsupported:true,cascadeId,stepIndex,error:'当前 Antigravity 客户端不支持回退预览'};
    }
    try{
      const rawPreviews=hasHandlerPreview
        ?await ctx.matchedChat.stepHandler.getRevertPreviews(cascadeId,revertToStepIndex)
        :await ctx.svc.getRevertPreview(cascadeId,revertToStepIndex);
      const files=(Array.isArray(rawPreviews)?rawPreviews:[]).map(item=>{
        const uri=String(item?.fileUri||item?.uri||'').trim();
        const actionNum=protoNum(item?.actionType,0);
        const action=actionNum===2?'create':actionNum===3?'delete':'modify';
        let additions=0,deletions=0;
        const lines=Array.isArray(item?.diff?.lines)?item.diff.lines:[];
        for(const line of lines){
          const lt=protoNum(line?.type,0);
          if(lt===1)additions++;
          else if(lt===2)deletions++;
        }
        return {
          uri,
          path:fileUriToLocalPath(uri||item?.path||''),
          action,
          outcome:'restore',
          additions,
          deletions
        };
      }).filter(f=>f.path||f.uri);
      return {
        ok:true,
        cascadeId,
        stepIndex,
        revertToStepIndex,
        canRevertFiles:true,
        conversationOnlySupported:true,
        files
      };
    }catch(error){
      return {ok:false,cascadeId,stepIndex,error:String(error?.message||error||'获取回退预览失败')};
    }
  }
  async function mobileEditMessage(cascadeId,{stepIndex,text='',images,mentions=[],revertFiles=false,mobileStyle=false}={}){
    if(disposed)return {ok:false,unsupported:true,error:'适配器已卸载'};
    if(!validCascadeId(cascadeId))return {ok:false,error:'无效的会话 ID'};
    if(!Number.isInteger(stepIndex)||stepIndex<0)return {ok:false,error:'无效的步骤索引'};
    const ctx=resolveMobileContexts(cascadeId);
    const hasHandlerRevert=typeof ctx.matchedChat?.stepHandler?.revertToIndex==='function';
    const hasSvcRevert=typeof ctx.svc?.revertToCascadeStep==='function';
    if(!hasHandlerRevert&&!hasSvcRevert){
      return {ok:false,unsupported:true,cascadeId,stepIndex,error:'当前 Antigravity 客户端不支持回退编辑历史消息'};
    }
    const canSend=Boolean(ctx.matchedChat||typeof ctx.svc?.sendUserCascadeMessage==='function'||ctx.fallbackChat);
    if(!canSend){
      return {ok:false,unsupported:true,cascadeId,stepIndex,error:'当前窗口无法重新发送编辑后的消息'};
    }
    const prompt=String(text||'').trim();
    let origUserStep=null;
    if(typeof ctx.svc?.getCascadeTrajectory==='function'){
      try{
        const data=await ctx.svc.getCascadeTrajectory({cascadeId});
        const steps=Array.isArray(data?.trajectory?.steps)?data.trajectory.steps:[];
        const hit=steps.find((s,idx)=>stepNumericIndex(s,idx)===stepIndex);
        if(hit?.step?.case==='userInput')origUserStep=hit.step.value||null;
      }catch{}
    }
    let mediaList=[];
    if(Array.isArray(images)){
      if(images.length){
        try{mediaList=buildMobileMediaList(images);}catch(err){
          return {ok:false,cascadeId,stepIndex,error:`图片附件解析失败: ${String(err?.message||err)}`};
        }
        if(!mediaList.length)return {ok:false,cascadeId,stepIndex,error:'图片附件数据为空或格式无效'};
      }
    }else if(images===undefined&&Array.isArray(origUserStep?.media)&&origUserStep.media.length){
      try{
        mediaList=await hydrateMedia(origUserStep.media,ctx.matchedChat?.stepHandler);
      }catch{
        mediaList=origUserStep.media.slice();
      }
    }
    if(!prompt&&!mediaList.length){
      return {ok:false,cascadeId,stepIndex,error:'编辑后的消息内容不能为空'};
    }
    const exec=executionState(cascadeId);
    const summary=store()?.getState?.()?.trajectorySummaries?.summaries?.[cascadeId]||null;
    const isBusy=Boolean(isMobileMainSessionOwnRunning(summary,exec)||exec?.live?.waiting||(exec?.waitingStepsCount||0)>0||(Array.isArray(summary?.waitingSteps)&&summary.waitingSteps.length>0));
    if(isBusy){
      await cancelInvocation(cascadeId);
      if(typeof setTimeout==='function')await new Promise(r=>setTimeout(r,120));
    }
    if(pendingEdit?.cascadeId===cascadeId)cancelEdit({restoreDraft:true});
    installRequestOverrides();
    const {items,mentionCount}=buildMobileMessageItems(prompt,mentions,cascadeId,{mobileStyle});
    const commentOverrides={
      artifactComments:Array.isArray(origUserStep?.artifactComments)?origUserStep.artifactComments:[],
      fileDiffComments:Array.isArray(origUserStep?.fileDiffComments)?origUserStep.fileDiffComments:[],
      fileComments:Array.isArray(origUserStep?.fileComments)?origUserStep.fileComments:[]
    };
    const revertToStepIndex=stepIndex-1;
    const conversationOnly=!revertFiles;
    let optRevert=null;
    try{optRevert=ctx.opt?.applyOptimisticRevert?.(cascadeId,revertToStepIndex)||null;}catch{}
    try{
      const revertRes=hasHandlerRevert
        ?await ctx.matchedChat.stepHandler.revertToIndex(cascadeId,revertToStepIndex,{conversationOnly})
        :await ctx.svc.revertToCascadeStep(cascadeId,revertToStepIndex,undefined,conversationOnly);
      if(revertRes?.sentAsPrompt){
        try{optRevert?.dispose?.();}catch{}
      }
    }catch(error){
      try{optRevert?.dispose?.();}catch{}
      return {ok:false,cascadeId,stepIndex,revertToStepIndex,error:String(error?.message||error||'回退会话失败')};
    }
    const sendRes=await sendMobileCascadeMessage(ctx,cascadeId,{
      items,
      media:mediaList,
      commentOverrides,
      resend:'edit',
      unsupportedError:'重发消息失败'
    });
    if(!sendRes.ok){
      return {ok:false,cascadeId,stepIndex,revertToStepIndex,reverted:true,error:sendRes.error||'重发消息失败'};
    }
    return {
      ok:true,
      cascadeId,
      replacedStepIndex:stepIndex,
      revertToStepIndex,
      revertedFiles:Boolean(revertFiles),
      imageCount:mediaList.length,
      mentionCount
    };
  }
  function quotaWindowMinutes(win,bucketId=''){
    const raw=String(win||bucketId||'').trim().toLowerCase();
    if(!raw)return null;
    if(raw==='weekly'||raw.includes('week'))return 10080;
    if(raw==='daily'||raw.includes('daily'))return 1440;
    const hm=raw.match(/(\d+)\s*h(?:our)?/);
    if(hm)return Number(hm[1])*60;
    const dm=raw.match(/(\d+)\s*d(?:ay)?/);
    if(dm)return Number(dm[1])*1440;
    const mm=raw.match(/(\d+)\s*m(?:in)?/);
    if(mm)return Number(mm[1]);
    return null;
  }
  function parseQuotaGroupModels(description=''){
    const text=String(description||'');
    const m=text.match(/Models within this group:\s*([^\n]+)/i);
    if(!m)return [];
    return m[1].replace(/\.+\s*$/,'').split(',').map(s=>s.trim()).filter(Boolean);
  }
  function normalizeQuotaBucket(bucket){
    if(!bucket||typeof bucket!=='object')return null;
    const bucketId=String(bucket.bucketId||bucket.id||'').trim();
    const win=String(bucket.window||'').trim();
    const rawFrac=bucket.remaining?.case==='remainingFraction'
      ?Number(bucket.remaining.value)
      :(typeof bucket.remainingFraction==='number'?bucket.remainingFraction:null);
    const remainingFraction=rawFrac!=null&&Number.isFinite(rawFrac)
      ?Math.max(0,Math.min(1,rawFrac))
      :null;
    const left=remainingFraction!=null?Math.round(remainingFraction*100):null;
    const resetMs=protoTimestampMs(bucket.resetTime)||protoNum(bucket.resetTimeMs,0)||null;
    const minutes=quotaWindowMinutes(win,bucketId);
    return {
      bucketId,
      name:String(bucket.displayName||win||bucketId||'').trim(),
      window:win,
      minutes,
      left,
      remainingFraction,
      resets:resetMs,
      disabled:Boolean(bucket.disabled),
      description:String(bucket.description||'').trim()
    };
  }
  async function mobileGetQuota({force=false}={}){
    if(disposed)return {ok:false,unsupported:true,error:'适配器已卸载'};
    let cap={};
    try{cap=capabilities()||{};}catch{}
    const account={
      email:String(cap.email||''),
      name:String(cap.name||''),
      plan:String(cap.plan||cap.tier?.name||''),
      planId:String(cap.planId||cap.tier?.id||''),
      subscription:cap.subscription&&typeof cap.subscription==='object'?safeMobileJson(cap.subscription,0):null
    };
    let raw=null;
    try{
      raw=await retrieveUserQuotaSummary(Boolean(force));
    }catch(error){
      const msg=String(error?.message||error||'');
      const unsupported=/unavailable|不支持/i.test(msg);
      return {ok:false,...(unsupported?{unsupported:true}:{}),account,error:msg||'获取账号配额失败'};
    }
    const resp=raw?.response&&typeof raw.response==='object'?raw.response:(raw&&typeof raw==='object'?raw:{});
    const rawGroups=Array.isArray(resp.groups)?resp.groups:[];
    const groups=[];
    for(const g of rawGroups){
      if(!g||typeof g!=='object')continue;
      const displayName=String(g.displayName||g.name||'').trim();
      const description=String(g.description||'').trim();
      const buckets=(Array.isArray(g.buckets)?g.buckets:[]).map(normalizeQuotaBucket).filter(Boolean);
      const firstId=buckets[0]?.bucketId||'';
      const prefixId=firstId.includes('-')?firstId.split('-')[0]:'';
      const id=String(g.id||prefixId||displayName.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'default');
      groups.push({
        id,
        displayName,
        description,
        models:parseQuotaGroupModels(description),
        buckets
      });
    }
    if(!groups.length&&Array.isArray(resp.buckets)&&resp.buckets.length){
      const buckets=resp.buckets.map(normalizeQuotaBucket).filter(Boolean);
      if(buckets.length){
        groups.push({
          id:'default',
          displayName:account.plan||'Quota',
          description:String(resp.description||'').trim(),
          models:[],
          buckets
        });
      }
    }
    return {
      ok:true,
      fetchedAtMs:Date.now(),
      account,
      description:String(resp.description||'').trim(),
      groups
    };
  }
  const keptFileChanges=new Map();
  const mobileTaskMetaByCid=new Map();
  const mobileSubagentCache=new Map();
  const MOBILE_SUBAGENT_MAX_OUTPUT_CHARS=8192;
  let cachedGitDiscardSchema=null;
  function resolveGitDiscardSchema(){
    if(cachedGitDiscardSchema)return cachedGitDiscardSchema;
    try{
      const keys=Object.getOwnPropertyNames(globalThis);
      for(let i=0;i<keys.length;i++){
        const k=keys[i];
        if(k==='window'||k==='self'||k==='top'||k==='parent'||k==='frames'||k==='globalThis')continue;
        let v;
        try{v=globalThis[k];}catch{continue;}
        if(!v||typeof v!=='object')continue;
        try{
          if(v.typeName==='exa.language_server_pb.GitDiscardRequest'&&Array.isArray(v.fields)){
            cachedGitDiscardSchema=v;
            return v;
          }
        }catch{}
      }
    }catch{}
    return null;
  }
  function extractRawTrajectoryDiffs(agentState){
    const sec=Array.isArray(agentState?.accumulatedSections)
      ?agentState.accumulatedSections.find(s=>s?.key==='file_diffs')
      :null;
    if(sec&&Array.isArray(sec.items)&&sec.items.length){
      const fromSec=sec.items.map(it=>it?.renderInfo?.content?.case==='fileDiff'?it.renderInfo.content.value:null).filter(Boolean);
      if(fromSec.length)return fromSec;
    }
    return Array.isArray(agentState?.trajectoryFileDiffs)?agentState.trajectoryFileDiffs:[];
  }
  function diffChangeSignature(d){
    const lastIdx=protoNum(d?.lastTouchedStepIndex,-1);
    const modLen=typeof d?.modifiedContent==='string'?d.modifiedContent.length:0;
    const modTs=protoTimestampMs(d?.lastModifiedAt);
    return `${lastIdx}:${modLen}:${modTs}`;
  }
  function estimateDiffLineCounts(orig,mod){
    if(orig===mod)return {added:0,removed:0,kind:'modified'};
    const splitLines=s=>{
      if(!s)return [];
      const norm=String(s).replace(/\r\n/g,'\n');
      return (norm.endsWith('\n')?norm.slice(0,-1):norm).split('\n');
    };
    const a=splitLines(orig);
    const b=splitLines(mod);
    if(!a.length&&b.length)return {added:b.length,removed:0,kind:'added'};
    if(a.length&&!b.length)return {added:0,removed:a.length,kind:'deleted'};
    let start=0;
    const minLen=Math.min(a.length,b.length);
    while(start<minLen&&a[start]===b[start])start++;
    let endA=a.length-1,endB=b.length-1;
    while(endA>=start&&endB>=start&&a[endA]===b[endB]){endA--;endB--;}
    const freq=new Map();
    for(let i=start;i<=endA;i++)freq.set(a[i],(freq.get(a[i])||0)+1);
    let common=0;
    for(let j=start;j<=endB;j++){
      const c=freq.get(b[j])||0;
      if(c>0){common++;freq.set(b[j],c-1);}
    }
    const removed=Math.max(0,(endA-start+1)-common);
    const added=Math.max(0,(endB-start+1)-common);
    return {added,removed,kind:'modified'};
  }
  function buildMobileChangesList(cascadeId,rawDiffs){
    const keptMap=keptFileChanges.get(cascadeId)||null;
    const out=[];
    for(const d of Array.isArray(rawDiffs)?rawDiffs:[]){
      if(!d||typeof d!=='object')continue;
      if(d.isArtifactFile||d.isKnowledgeFile||d.isNoop)continue;
      const uri=String(d.uri||d.absoluteUri||d.fileUri||'').trim();
      const path=fileUriToLocalPath(uri||d.path||'');
      if(!uri&&!path)continue;
      const key=uri||localPathToFileUri(path);
      const sig=diffChangeSignature(d);
      if(keptMap&&keptMap.get(key)===sig)continue;
      let added=protoNum(d.additions??d.added,-1);
      let removed=protoNum(d.deletions??d.removed,-1);
      let kind=String(d.kind||'').trim();
      if((added<0||removed<0)&&(typeof d.originalContent==='string'||typeof d.modifiedContent==='string')){
        const orig=typeof d.originalContent==='string'?d.originalContent:'';
        const mod=typeof d.modifiedContent==='string'?d.modifiedContent:'';
        if(orig===mod&&d.firstTouchedStepIndex==null&&d.lastTouchedStepIndex==null)continue;
        const est=estimateDiffLineCounts(orig,mod);
        if(added<0)added=est.added;
        if(removed<0)removed=est.removed;
        if(!kind)kind=est.kind;
      }
      out.push({
        uri:key,
        path,
        added:Math.max(0,added<0?0:added),
        removed:Math.max(0,removed<0?0:removed),
        ...(kind&&kind!=='modified'?{kind}:{})
      });
    }
    return out;
  }
  function normalizeChangeTargetUri(rawPath,wsUri=''){
    const raw=String(rawPath||'').trim();
    if(!raw)return '';
    if(/^file:\/\//i.test(raw))return raw;
    if(/^\/|^[A-Za-z]:[\\/]/.test(raw))return localPathToFileUri(raw);
    const base=fileUriToLocalPath(wsUri||'').replace(/\\/g,'/').replace(/\/+$/,'');
    if(!base)return '';
    return localPathToFileUri(`${base}/${raw.replace(/^\/+/,'')}`);
  }
  async function mobileResolveChanges(cascadeId,action,{paths}={}){
    if(disposed)return {ok:false,unsupported:true,error:'适配器已卸载'};
    if(!validCascadeId(cascadeId))return {ok:false,error:'无效的会话 ID'};
    const act=String(action||'').trim().toLowerCase();
    if(act!=='keep'&&act!=='undo'){
      return {ok:false,unsupported:true,cascadeId,error:`不支持的变更审阅操作: ${act}`};
    }
    let svc=sendService;
    try{svc ||= service();}catch{}
    const wsUri=workspaceUri(cascadeId)||'';
    let agentState=resolveAgentProvider(cascadeId)?.getState?.()||null;
    let rawDiffs=extractRawTrajectoryDiffs(agentState);
    if(!rawDiffs.length&&typeof svc?.getTrajectoryFileDiffs==='function'){
      try{
        const diffRes=await svc.getTrajectoryFileDiffs({conversationId:cascadeId});
        const list=Array.isArray(diffRes?.diffs)?diffRes.diffs:(Array.isArray(diffRes?.trajectoryFileDiffs)?diffRes.trajectoryFileDiffs:[]);
        if(list.length)rawDiffs=list;
      }catch{}
    }
    if(!rawDiffs.length&&!agentState){
      agentState=await fetchTransientAgentState(svc,cascadeId);
      rawDiffs=extractRawTrajectoryDiffs(agentState);
    }
    const diffByUri=new Map();
    for(const d of rawDiffs){
      if(!d||d.isArtifactFile||d.isKnowledgeFile||d.isNoop)continue;
      const u=String(d.uri||d.absoluteUri||d.fileUri||'').trim();
      if(u)diffByUri.set(u,d);
    }
    const requestedUris=[];
    const seenUri=new Set();
    const pushUri=u=>{
      const clean=String(u||'').trim();
      if(clean&&!seenUri.has(clean)){seenUri.add(clean);requestedUris.push(clean);}
    };
    if(Array.isArray(paths)&&paths.length){
      for(const p of paths){
        const u=normalizeChangeTargetUri(p,wsUri);
        if(u)pushUri(u);
      }
    }else{
      for(const u of diffByUri.keys())pushUri(u);
    }
    const resolvedPaths=requestedUris.map(u=>fileUriToLocalPath(u));
    if(act==='keep'){
      if(!requestedUris.length){
        return {ok:true,action:'keep',cascadeId,paths:[],resolvedCount:0,alreadyOnDisk:true,noop:true};
      }
      let keptMap=keptFileChanges.get(cascadeId);
      if(!keptMap){keptMap=new Map();keptFileChanges.set(cascadeId,keptMap);}
      for(const u of requestedUris){
        const d=diffByUri.get(u);
        keptMap.set(u,d?diffChangeSignature(d):'manual');
      }
      return {ok:true,action:'keep',cascadeId,paths:resolvedPaths,resolvedCount:resolvedPaths.length,alreadyOnDisk:true};
    }
    // act === 'undo'
    if(!requestedUris.length){
      return {ok:true,action:'undo',cascadeId,paths:[],resolvedCount:0,method:'noop',noop:true};
    }
    const canGitDiscard=Boolean(typeof svc?.gitDiscard==='function'&&wsUri);
    const canWriteRestore=typeof svc?.writeFile==='function';
    if(!canGitDiscard&&!canWriteRestore){
      return {ok:false,unsupported:true,action:'undo',cascadeId,error:'当前 Antigravity 客户端不支持撤销文件变更'};
    }
    let method='';
    let undoneUris=[];
    let gitErr=null;
    if(canGitDiscard){
      try{
        const schema=resolveGitDiscardSchema();
        const reqInit={workspaceUri:wsUri,conversationId:cascadeId,uris:requestedUris,unstagedOnly:true};
        const req=schema&&typeof Wb==='function'?Wb(schema,reqInit):reqInit;
        await svc.gitDiscard(req);
        method='gitDiscard';
        undoneUris=requestedUris.slice();
      }catch(err){
        gitErr=err;
      }
    }
    if(!undoneUris.length&&canWriteRestore){
      const restored=[];
      for(const u of requestedUris){
        const d=diffByUri.get(u);
        if(!d||typeof d.originalContent!=='string'||(d.originalContent===''&&!d.originalContentHash))continue;
        try{
          const enc=typeof TextEncoder!=='undefined'
            ?new TextEncoder().encode(d.originalContent)
            :(typeof Buffer!=='undefined'?new Uint8Array(Buffer.from(d.originalContent,'utf8')):null);
          if(!enc)continue;
          await svc.writeFile({uri:u,content:enc,overwrite:true});
          restored.push(u);
        }catch{}
      }
      if(restored.length){
        method='writeFileRestore';
        undoneUris=restored;
      }
    }
    if(!undoneUris.length){
      if(gitErr){
        return {ok:false,action:'undo',cascadeId,paths:resolvedPaths,error:String(gitErr?.message||gitErr||'撤销文件变更失败')};
      }
      return {ok:false,unsupported:true,action:'undo',cascadeId,paths:resolvedPaths,error:'未找到可安全还原的原始文件内容'};
    }
    const keptMap=keptFileChanges.get(cascadeId);
    if(keptMap){
      for(const u of undoneUris)keptMap.delete(u);
      if(!keptMap.size)keptFileChanges.delete(cascadeId);
    }
    const undonePaths=undoneUris.map(u=>fileUriToLocalPath(u));
    return {ok:true,action:'undo',cascadeId,paths:undonePaths,resolvedCount:undonePaths.length,method};
  }
  async function fetchMobileBackgroundTasksForCascade(svc,cascadeId){
    if(disposed||typeof svc?.listBackgroundTasks!=='function')return [];
    let timer=null;
    try{
      const res=await Promise.race([
        Promise.resolve(svc.listBackgroundTasks({})).catch(()=>null),
        new Promise(resolve=>{timer=setTimeout(()=>resolve(null),1500);})
      ]);
      const list=Array.isArray(res?.tasks)?res.tasks:[];
      return list.filter(item=>String(item?.conversationId||'')===cascadeId);
    }catch{
      return [];
    }finally{
      if(timer)clearTimeout(timer);
    }
  }
  function parseTaskStepIndexFromId(taskId=''){
    const m=/^(?:.*\/)?task-(\d+)$|^step__(\d+)$|^cmd:(\d+)$/.exec(String(taskId||'').trim());
    if(!m)return -1;
    const raw=m[1]??m[2]??m[3];
    const n=Number(raw);
    return Number.isInteger(n)&&n>=0?n:-1;
  }
  function tailMobileOutput(fullText,maxChars=MOBILE_MAX_OUTPUT_CHARS){
    const text=String(fullText??'');
    const offset=text.length;
    const truncated=offset>maxChars;
    return {text:truncated?text.slice(-maxChars):text,offset,truncated};
  }
  function extractRunCommandFullOutput(val){
    if(!val||typeof val!=='object')return '';
    const combined=val.combinedOutput?.full||val.combinedOutput?.truncated||val.combinedOutputSnapshot?.full||val.combinedOutputSnapshot?.truncated||'';
    if(combined)return String(combined);
    const stdout=val.stdoutOutput?.full||val.stdoutOutput?.truncated||val.stdout||val.stdoutBuffer||'';
    const stderr=val.stderrOutput?.full||val.stderrOutput?.truncated||val.stderr||val.stderrBuffer||'';
    return [stdout,stderr].filter(Boolean).join('\n');
  }
  function buildMobileTasks(cascadeId,agentState,rawSteps,normalizedSteps,subagentList,runningBgTasks=[]){
    const tasksById=new Map();
    const byStepIndex=new Map();
    const metaMap=new Map();
    const recordMeta=(id,meta)=>{
      if(!id)return;
      const prev=metaMap.get(id)||{};
      metaMap.set(id,{...prev,...meta});
    };
    const registerBgSnap=(snap,stepObj,isRunning)=>{
      if(!snap||typeof snap!=='object')return;
      const stepIdx=protoNum(snap.stepIndex,-1);
      const id=String(snap.taskId||(stepIdx>=0?`step__${stepIdx}`:'')).trim();
      if(!id)return;
      const toolName=String(snap.toolName||'').trim();
      const kind=(toolName==='run_command'||toolName==='runCommand'||stepObj?.step?.case==='runCommand')
        ?'command'
        :(toolName==='invoke_subagent'?'agent':'other');
      const cmdVal=stepObj?.step?.case==='runCommand'?stepObj.step.value:null;
      const command=String(cmdVal?.commandLine||cmdVal?.proposedCommandLine||'').trim();
      const description=String(snap.description||snap.toolSummary||command||toolName||'Background Task').trim().slice(0,200);
      const summary=String(snap.toolSummary||'').trim();
      const startedAt=protoTimestampMs(snap.startTime)||protoTimestampMs(stepObj?.metadata?.createdAt)||0;
      const logUri=String(snap.logUri||'').trim();
      const task={
        id,
        kind,
        description,
        status:isRunning?'running':'succeeded',
        startedAt,
        ...(stepObj?.metadata?.toolCall?.id?{toolUseId:String(stepObj.metadata.toolCall.id)}:{}),
        ...(command?{command}:{}),
        ...(summary?{summary}:{}),
        output:Boolean(logUri||cmdVal),
        stoppable:Boolean(isRunning&&stepIdx>=0)
      };
      tasksById.set(id,task);
      if(stepIdx>=0)byStepIndex.set(stepIdx,id);
      recordMeta(id,{
        kind,
        stepIndex:stepIdx,
        logUri,
        terminalId:String(cmdVal?.terminalId||''),
        commandId:String(cmdVal?.commandId||'')
      });
    };
    // 1. Live backgroundTasks from agentState + svc.listBackgroundTasks
    for(const item of Array.isArray(agentState?.backgroundTasks)?agentState.backgroundTasks:[]){
      registerBgSnap(item?.taskSnapshot,item?.step,true);
    }
    for(const item of Array.isArray(runningBgTasks)?runningBgTasks:[]){
      if(item?.task)registerBgSnap(item.task,null,true);
    }
    // 2. Completed background_tasks from accumulatedSections
    const bgSec=Array.isArray(agentState?.accumulatedSections)
      ?agentState.accumulatedSections.find(s=>s?.key==='background_tasks')
      :null;
    for(const item of Array.isArray(bgSec?.items)?bgSec.items:[]){
      const id=String(item?.id||'').trim();
      if(!id||tasksById.has(id))continue;
      const info=item?.renderInfo;
      if(!info)continue;
      const tv=info.content?.case==='taskView'?info.content.value:null;
      const logUri=String(tv?.logUri||'').trim();
      const stepIdx=parseTaskStepIndexFromId(id);
      const icon=String(info.icon||'');
      const failed=/error|fail|cancel|close/i.test(icon);
      const desc=String(tv?.header||info.label||'Background Task').trim().slice(0,200);
      const task={
        id,
        kind:'other',
        description:desc,
        status:failed?'failed':'succeeded',
        startedAt:0,
        ...(info.label&&info.label!==desc?{summary:String(info.label).trim()}:{}),
        output:Boolean(logUri),
        stoppable:false
      };
      tasksById.set(id,task);
      if(stepIdx>=0)byStepIndex.set(stepIdx,id);
      recordMeta(id,{kind:'other',stepIndex:stepIdx,logUri});
    }
    // 3. runCommand steps in trajectory (running + completed)
    const rawByIdx=new Map();
    for(let i=0;i<(Array.isArray(rawSteps)?rawSteps.length:0);i++){
      rawByIdx.set(stepNumericIndex(rawSteps[i],i),rawSteps[i]);
    }
    for(const st of Array.isArray(normalizedSteps)?normalizedSteps:[]){
      if(st?.case!=='runCommand')continue;
      const stepIdx=protoNum(st.stepIndex,-1);
      const rawStep=rawByIdx.get(stepIdx)||null;
      const cmdLine=String(st.commandLine||st.proposedCommandLine||'').trim();
      const toolUseId=String(rawStep?.metadata?.toolCall?.id||'').trim();
      const isRunning=[1,2,8,9,11].includes(st.status);
      const isFailed=!isRunning&&(st.status===6||st.status===7||st.status===12||st.userRejected||st.timedOut||(st.exitCode!=null&&st.exitCode!==0));
      const status=isRunning?'running':isFailed?'failed':'succeeded';
      const summary=isRunning
        ?'Running'
        :(st.timedOut?'Timed out':st.userRejected?'Rejected':(st.exitCode!=null?`exit ${st.exitCode}`:''));
      const existingId=stepIdx>=0?byStepIndex.get(stepIdx):null;
      if(existingId&&tasksById.has(existingId)){
        const cur=tasksById.get(existingId);
        cur.kind='command';
        if(cmdLine&&!cur.command)cur.command=cmdLine;
        if(toolUseId&&!cur.toolUseId)cur.toolUseId=toolUseId;
        if(st.startedAtMs&&!cur.startedAt)cur.startedAt=st.startedAtMs;
        if(st.output)cur.output=true;
        if(summary&&!cur.summary)cur.summary=summary;
        recordMeta(existingId,{kind:'command',stepIndex:stepIdx,terminalId:st.terminalId||'',commandId:st.commandId||''});
        continue;
      }
      const id=String(st.commandId||(stepIdx>=0?`cmd:${stepIdx}`:'')).trim();
      if(!id)continue;
      const task={
        id,
        kind:'command',
        description:(cmdLine||'Command').slice(0,200),
        status,
        startedAt:st.startedAtMs||st.createdAtMs||0,
        ...(toolUseId?{toolUseId}:{}),
        ...(cmdLine?{command:cmdLine}:{}),
        ...(summary?{summary}:{}),
        output:Boolean(st.output||st.commandId||st.terminalId||st.status===2||st.status===3||st.status===7),
        stoppable:Boolean(isRunning&&(stepIdx>=0||st.terminalId))
      };
      tasksById.set(id,task);
      if(stepIdx>=0)byStepIndex.set(stepIdx,id);
      recordMeta(id,{kind:'command',stepIndex:stepIdx,terminalId:st.terminalId||'',commandId:st.commandId||''});
    }
    // 4. Subagent tasks (strictly aligned: toolUseId === sub.id === AgentItem.id)
    const allSummaries=store()?.getState?.()?.trajectorySummaries?.summaries||{};
    for(const sub of Array.isArray(subagentList)?subagentList:[]){
      const id=String(sub?.id||'').trim();
      if(!id||tasksById.has(id))continue;
      const sum=allSummaries?.[id]||null;
      const cached=mobileSubagentCache.get(id)||null;
      const subStepCount=protoNum(sub.stepCount,0);
      const subModMs=protoNum(sub.lastModifiedAtMs,0);
      let taskStatus='';
      if(cached&&cached.stepCount===subStepCount&&(subModMs===0||cached.updatedAtMs===subModMs)){
        taskStatus=cached.status;
      }else{
        const stLower=String(sub.status||'').toLowerCase();
        const isRunning=Boolean(!sum?.killed&&(stLower==='running'||isRunningSubagentCascadeStatus(sum?.status)));
        const isFailed=Boolean(!isRunning&&(stLower==='failed'||stLower==='error'||sum?.status===5||sum?.hasError===true||protoNum(sum?.latestExecutorTerminationReason,0)===1));
        taskStatus=isRunning?'running':isFailed?'failed':'succeeded';
      }
      const isRunning=taskStatus==='running';
      const task={
        id,
        kind:'agent',
        description:String(cached?.description||sub.title||sub.role||sub.typeName||'Subagent').trim().slice(0,200),
        status:taskStatus,
        startedAt:protoNum(cached?.startedAtMs,protoNum(sub.createdAtMs,0)),
        toolUseId:id,
        ...(subStepCount?{summary:`${subStepCount} steps`}:{}),
        output:true,
        stoppable:isRunning
      };
      tasksById.set(id,task);
      recordMeta(id,{kind:'agent',agentId:id});
    }
    mobileTaskMetaByCid.set(cascadeId,metaMap);
    const list=[...tasksById.values()].filter(t=>t.status==='running');
    list.sort((a,b)=>(b.startedAt-a.startedAt)||a.id.localeCompare(b.id));
    return list;
  }
  async function readTextFromLogUri(svc,logUri){
    if(!logUri||typeof svc?.readFile!=='function')return null;
    try{
      const rf=await svc.readFile({uri:logUri});
      const content=rf?.content;
      if(content instanceof Uint8Array){
        return typeof TextDecoder!=='undefined'
          ?new TextDecoder('utf-8',{fatal:false}).decode(content)
          :(typeof Buffer!=='undefined'?Buffer.from(content).toString('utf8'):'');
      }
      if(typeof content==='string')return content;
      return '';
    }catch{
      return null;
    }
  }
  async function mobileReadTaskOutput(cascadeId,taskId){
    if(disposed)return {ok:false,unsupported:true,error:'适配器已卸载'};
    if(!validCascadeId(cascadeId))return {ok:false,error:'无效的会话 ID'};
    const tid=String(taskId||'').trim();
    if(!tid)return {ok:false,cascadeId,error:'缺少任务 ID'};
    let svc=sendService;
    try{svc ||= service();}catch{}
    if(!svc)return {ok:false,unsupported:true,cascadeId,taskId:tid,error:'当前 Antigravity 服务不可用'};
    let agentState=resolveAgentProvider(cascadeId)?.getState?.()||null;
    const cachedMeta=mobileTaskMetaByCid.get(cascadeId)?.get(tid)||null;
    // 1. Check logUri from cached meta, agentState, or live listBackgroundTasks
    let logUri=cachedMeta?.logUri||'';
    if(!logUri&&agentState){
      const bgHit=(Array.isArray(agentState.backgroundTasks)?agentState.backgroundTasks:[])
        .find(x=>String(x?.taskSnapshot?.taskId||'')===tid);
      if(bgHit?.taskSnapshot?.logUri)logUri=String(bgHit.taskSnapshot.logUri);
      if(!logUri){
        const bgSec=(Array.isArray(agentState.accumulatedSections)?agentState.accumulatedSections:[])
          .find(s=>s?.key==='background_tasks');
        const secHit=(Array.isArray(bgSec?.items)?bgSec.items:[]).find(x=>String(x?.id||'')===tid);
        if(secHit?.renderInfo?.content?.case==='taskView'&&secHit.renderInfo.content.value?.logUri){
          logUri=String(secHit.renderInfo.content.value.logUri);
        }
      }
    }
    if(!logUri&&typeof svc.listBackgroundTasks==='function'){
      const bgList=await fetchMobileBackgroundTasksForCascade(svc,cascadeId);
      const hit=bgList.find(x=>String(x?.task?.taskId||'')===tid);
      if(hit?.task?.logUri)logUri=String(hit.task.logUri);
    }
    if(logUri){
      const logText=await readTextFromLogUri(svc,logUri);
      if(logText!==null){
        const res=tailMobileOutput(logText);
        return {ok:true,cascadeId,taskId:tid,...res};
      }
    }
    // 2. Check subagent trajectory output if taskId matches a subagent
    const subList=subagents(cascadeId);
    const subHit=subList.find(s=>s.id===tid)||(cachedMeta?.kind==='agent'&&validCascadeId(cachedMeta.agentId)?{id:cachedMeta.agentId}:null);
    if(subHit&&typeof svc.getCascadeTrajectory==='function'){
      try{
        const subData=await svc.getCascadeTrajectory({cascadeId:subHit.id});
        const subSteps=Array.isArray(subData?.trajectory?.steps)?subData.trajectory.steps:[];
        const parts=[];
        for(const st of subSteps){
          const c=st?.step?.case;
          const v=st?.step?.value||{};
          if(c==='plannerResponse'){
            const txt=String(v.modifiedResponse||v.response||'').trim();
            if(txt)parts.push(txt);
          }else if(c==='notifyUser'){
            const txt=String(v.notificationContent||v.message||'').trim();
            if(txt)parts.push(txt);
          }else if(c==='errorMessage'){
            const err=v.error||v;
            const txt=String(err.userErrorMessage||err.shortError||err.message||'').trim();
            if(txt)parts.push(`[Error] ${txt}`);
          }
        }
        const res=tailMobileOutput(parts.join('\n\n'));
        return {ok:true,cascadeId,taskId:tid,...res};
      }catch(error){
        return {ok:false,cascadeId,taskId:tid,error:String(error?.message||error||'读取子代理输出失败')};
      }
    }
    // 3. Check runCommand step in trajectory
    if(typeof svc.getCascadeTrajectory==='function'){
      try{
        if(!agentState)agentState=await fetchTransientAgentState(svc,cascadeId);
        const data=await svc.getCascadeTrajectory({cascadeId});
        const rawSteps=mergeLiveSliceSteps(Array.isArray(data?.trajectory?.steps)?data.trajectory.steps:[],agentState);
        const wantedStepIdx=cachedMeta?.stepIndex!=null&&cachedMeta.stepIndex>=0
          ?cachedMeta.stepIndex
          :parseTaskStepIndexFromId(tid);
        let matchedStep=null;
        for(let i=0;i<rawSteps.length;i++){
          const st=rawSteps[i];
          const idx=stepNumericIndex(st,i);
          if(st?.step?.case==='runCommand'){
            const val=st.step.value||{};
            if(String(val.commandId||'')===tid||(wantedStepIdx>=0&&idx===wantedStepIdx)){
              matchedStep=st;
              break;
            }
          }else if(wantedStepIdx>=0&&idx===wantedStepIdx){
            matchedStep=st;
          }
        }
        if(matchedStep){
          if(matchedStep.step?.case==='runCommand'){
            const full=extractRunCommandFullOutput(matchedStep.step.value);
            const res=tailMobileOutput(full);
            return {ok:true,cascadeId,taskId:tid,...res};
          }
          if(matchedStep.step?.case==='generic'){
            const full=String(matchedStep.step.value?.result?.result||matchedStep.step.value?.result?.stepRenderInfo?.markdown||'');
            const res=tailMobileOutput(full);
            return {ok:true,cascadeId,taskId:tid,...res};
          }
        }
      }catch(error){
        return {ok:false,cascadeId,taskId:tid,error:String(error?.message||error||'读取任务输出失败')};
      }
    }
    return {ok:false,notFound:true,cascadeId,taskId:tid,error:'未找到对应的任务或输出'};
  }
  async function mobileStopTask(cascadeId,{taskId='',agentId=''}={}){
    if(disposed)return {ok:false,unsupported:true,error:'适配器已卸载'};
    if(!validCascadeId(cascadeId))return {ok:false,error:'无效的会话 ID'};
    const tid=String(taskId||'').trim();
    const aid=String(agentId||'').trim();
    if(!tid&&!aid)return {ok:false,cascadeId,error:'缺少要停止的任务或子代理 ID'};
    let svc=sendService;
    try{svc ||= service();}catch{}
    if(!svc)return {ok:false,unsupported:true,cascadeId,error:'当前 Antigravity 服务不可用'};
    // 1. Subagent stop path
    const subList=subagents(cascadeId);
    const targetSubId=aid||(subList.find(s=>s.id===tid)?.id||'');
    if(targetSubId){
      if(!validCascadeId(targetSubId))return {ok:false,cascadeId,error:'无效的子代理 ID'};
      if(typeof svc.cancelCascadeInvocation==='function'){
        try{
          await svc.cancelCascadeInvocation({cascadeId:targetSubId});
          return {ok:true,cascadeId,kind:'agent',agentId:targetSubId,stopped:true};
        }catch(err){
          if(typeof svc.forceStopCascadeTree==='function'){
            await svc.forceStopCascadeTree({cascadeId:targetSubId});
            return {ok:true,cascadeId,kind:'agent',agentId:targetSubId,stopped:true};
          }
          return {ok:false,cascadeId,kind:'agent',agentId:targetSubId,error:String(err?.message||err||'停止子代理失败')};
        }
      }
      if(typeof svc.forceStopCascadeTree==='function'){
        await svc.forceStopCascadeTree({cascadeId:targetSubId});
        return {ok:true,cascadeId,kind:'agent',agentId:targetSubId,stopped:true};
      }
      return {ok:false,unsupported:true,cascadeId,kind:'agent',agentId:targetSubId,error:'当前 Antigravity 客户端不支持停止子代理'};
    }
    // 2. Background task / command stop path
    const cachedMeta=mobileTaskMetaByCid.get(cascadeId)?.get(tid)||null;
    let stepIndex=cachedMeta?.stepIndex!=null&&cachedMeta.stepIndex>=0?cachedMeta.stepIndex:parseTaskStepIndexFromId(tid);
    let terminalId=String(cachedMeta?.terminalId||'');
    if(stepIndex<0){
      const agentState=resolveAgentProvider(cascadeId)?.getState?.()||null;
      const bgHit=(Array.isArray(agentState?.backgroundTasks)?agentState.backgroundTasks:[])
        .find(x=>String(x?.taskSnapshot?.taskId||'')===tid);
      if(bgHit?.taskSnapshot?.stepIndex!=null)stepIndex=protoNum(bgHit.taskSnapshot.stepIndex,-1);
    }
    if(stepIndex<0&&typeof svc.listBackgroundTasks==='function'){
      const bgList=await fetchMobileBackgroundTasksForCascade(svc,cascadeId);
      const hit=bgList.find(x=>String(x?.task?.taskId||'')===tid);
      if(hit?.task?.stepIndex!=null)stepIndex=protoNum(hit.task.stepIndex,-1);
    }
    if((stepIndex<0||!terminalId)&&typeof svc.getCascadeTrajectory==='function'){
      try{
        const data=await svc.getCascadeTrajectory({cascadeId});
        const steps=Array.isArray(data?.trajectory?.steps)?data.trajectory.steps:[];
        for(let i=0;i<steps.length;i++){
          const st=steps[i];
          if(st?.step?.case!=='runCommand')continue;
          const idx=stepNumericIndex(st,i);
          const val=st.step.value||{};
          if(String(val.commandId||'')===tid||(stepIndex>=0&&idx===stepIndex)){
            if(stepIndex<0)stepIndex=idx;
            if(!terminalId&&val.terminalId)terminalId=String(val.terminalId);
            break;
          }
        }
      }catch{}
    }
    if(stepIndex<0&&!terminalId){
      return {ok:false,notFound:true,cascadeId,taskId:tid,error:'未找到对应的运行中任务'};
    }
    if(stepIndex>=0&&typeof svc.cancelCascadeSteps==='function'){
      try{
        await svc.cancelCascadeSteps(cascadeId,[stepIndex]);
        if(terminalId&&typeof svc.closeTerminal==='function'){
          try{await svc.closeTerminal({terminalId,force:true});}catch{}
        }
        return {ok:true,cascadeId,kind:'command',taskId:tid,stepIndex,stopped:true};
      }catch(err){
        if(terminalId&&typeof svc.closeTerminal==='function'){
          try{
            await svc.closeTerminal({terminalId,force:true});
            return {ok:true,cascadeId,kind:'terminal',taskId:tid,terminalId,stopped:true};
          }catch{}
        }
        return {ok:false,cascadeId,taskId:tid,error:String(err?.message||err||'停止后台任务失败')};
      }
    }
    if(terminalId&&typeof svc.closeTerminal==='function'){
      try{
        await svc.closeTerminal({terminalId,force:true});
        return {ok:true,cascadeId,kind:'terminal',taskId:tid,terminalId,stopped:true};
      }catch(err){
        return {ok:false,cascadeId,taskId:tid,error:String(err?.message||err||'关闭终端任务失败')};
      }
    }
    return {ok:false,unsupported:true,cascadeId,taskId:tid,error:'当前 Antigravity 客户端不支持停止该任务'};
  }
  function isRunningSubagentCascadeStatus(status){
    if(status===2||status===3||status===4)return true;
    const s=String(status||'').trim().toUpperCase();
    return s==='RUNNING'||s==='WORKING'||s==='BUSY'||s==='CANCELING';
  }
  function isMobileMainSessionOwnRunning(summary,exec,trajDataStatus=0){
    if(summary?.killed)return false;
    return Boolean(
      isRunningSubagentCascadeStatus(summary?.status)
      ||isRunningSubagentCascadeStatus(trajDataStatus)
      ||isRunningSubagentCascadeStatus(exec?.status)
      ||Boolean(exec?.live?.inFlightStep)
    );
  }
  function hasMobileBackgroundActivity(summary,exec){
    if(summary?.killed)return false;
    return Boolean(
      summary?.notFullyIdle
      ||exec?.notFullyIdle
      ||summary?.hasRunningSubagents
      ||exec?.hasRunningSubagents
      ||(protoNum(summary?.backgroundTaskCount,0)>0)
      ||(protoNum(exec?.backgroundTaskCount,0)>0)
    );
  }
  function stripBlockquotePrefix(text=''){
    const raw=String(text||'').trim();
    if(!raw)return '';
    const lines=raw.split(/\r?\n/);
    const quotedCount=lines.filter(l=>/^>\s?/.test(l)).length;
    if(quotedCount>0&&quotedCount>=Math.ceil(lines.length*0.5)){
      return lines.map(l=>l.replace(/^>\s?/,'')).join('\n').trim();
    }
    return raw;
  }
  function clipSubagentOneLine(text='',max=80){
    const line=String(text||'').split(/\r?\n/).map(s=>s.trim()).find(Boolean)||'';
    const compact=line.replace(/\s+/g,' ').trim();
    if(!compact)return '';
    return compact.length<=max?compact:`${compact.slice(0,max-1)}...`;
  }
  function extractSubagentIdentity(sub,summary){
    const meta=summary?.trajectoryMetadata||{};
    const spec=meta.subagentSpec||{};
    const scriptName=String(meta.agentScript?.name||'').trim();
    const rawRole=String(spec.role||sub?.role||'').trim();
    const rawType=String(spec.typeName||sub?.typeName||'').trim();
    const roleMatch=/^Swarm Worker\s*\(([^)]+)\)$/i.exec(rawRole);
    const isSwarmWorker=rawType.toLowerCase()==='worker'||Boolean(roleMatch);
    const name=isSwarmWorker
      ?(scriptName||roleMatch?.[1]?.trim()||rawRole||String(sub?.id||'').slice(0,8))
      :(rawRole||scriptName||rawType||String(summary?.summary||sub?.title||'').trim()||String(sub?.id||'').slice(0,8));
    const agentType=isSwarmWorker?'Swarm Worker':(rawType||scriptName||'Subagent');
    const role=rawRole||(isSwarmWorker?`Swarm Worker (${name})`:name);
    const description=isSwarmWorker?`@${name}`:(rawRole||name||'Subagent');
    return {isSwarmWorker,name,role,agentType,description,spec};
  }
  function resolveMobileSubagentStatus(summary,trajData,rawSteps,agentState){
    const killed=Boolean(summary?.killed);
    const sumStatus=protoNum(summary?.status,0);
    const dataStatus=protoNum(trajData?.status,0);
    const trajStatus=protoNum(trajData?.trajectory?.status,0);
    const asStatus=protoNum(agentState?.status,0);
    const steps=Array.isArray(rawSteps)?rawSteps:[];
    let lastStep=null;
    let lastActiveStep=null;
    let passedLastPlanner=false;
    for(let i=steps.length-1;i>=0;i--){
      const s=steps[i];
      if(!s)continue;
      const c=String(s.step?.case||'');
      if(c==='systemMessage')continue;
      if(!lastStep)lastStep=s;
      if(!passedLastPlanner){
        const stNum=protoNum(s.status,0);
        if(stNum===1||stNum===2||stNum===8||stNum===9||stNum===11){
          const tn=String(s.metadata?.toolCall?.name||'').trim().toLowerCase();
          if(tn!=='swarm_wait'&&tn!=='schedule'){
            lastActiveStep=s;
          }
        }
        if(c==='plannerResponse')passedLastPlanner=true;
      }
      if(lastStep&&passedLastPlanner)break;
    }
    const lastStepCase=String(lastStep?.step?.case||'');
    const lastStepTool=String(lastStep?.metadata?.toolCall?.name||'').trim().toLowerCase();
    const lastStepStatus=protoNum(lastStep?.status,0);
    // A swarm worker parked on swarm_wait (done or waiting) with no other active step is idle/waiting, never running.
    const parkedOnSwarmWait=Boolean(
      lastStepTool==='swarm_wait'
      &&(lastStepStatus===3||lastStepStatus===9)
      &&!lastActiveStep
    );
    const hasRunningSignal=Boolean(
      !killed
      &&!parkedOnSwarmWait
      &&(
        isRunningSubagentCascadeStatus(sumStatus)
        ||isRunningSubagentCascadeStatus(dataStatus)
        ||isRunningSubagentCascadeStatus(trajStatus)
        ||isRunningSubagentCascadeStatus(asStatus)
        ||Boolean(summary?.notFullyIdle)
        ||Boolean(lastActiveStep)
      )
    );
    if(hasRunningSignal)return 'running';
    const sumTerm=protoNum(summary?.latestExecutorTerminationReason,0);
    const asTerm=protoNum(agentState?.executorMetadata?.terminationReason,0);
    const hasFailedSignal=Boolean(
      sumStatus===5
      ||dataStatus===5
      ||trajStatus===5
      ||summary?.hasError===true
      ||sumTerm===1
      ||asTerm===1
      ||(lastStepCase==='errorMessage'&&lastStepStatus!==5)
      ||(Boolean(summary?.interrupted)&&!killed)
    );
    if(hasFailedSignal)return 'failed';
    return 'succeeded';
  }
  function cleanSubagentAssignmentText(raw=''){
    let txt=String(raw||'').trim();
    if(!txt)return '';
    const msgMatch=/^\[Message\]\s+[^\n]*?\bcontent=([\s\S]*)$/i.exec(txt);
    if(msgMatch)txt=msgMatch[1].trim();
    if(/^\[(?:swarm|board)\]\s+/i.test(txt))return '';
    txt=txt.replace(/^You have just started\.\s*Your assignment\s*\([^)]*\):\s*/i,'').trim();
    return txt;
  }
  function extractSubagentPrompt(rawSteps,spec){
    const fromSpec=cleanSubagentAssignmentText(spec?.initialPrompt||'');
    if(fromSpec)return clipMobileText(fromSpec,4096);
    const steps=Array.isArray(rawSteps)?rawSteps:[];
    const limit=Math.min(steps.length,12);
    let fallbackUser='';
    for(let i=0;i<limit;i++){
      const st=steps[i];
      const c=String(st?.step?.case||'');
      const v=st?.step?.value||{};
      if(c==='systemMessage'){
        const rInfo=v.renderInfo||{};
        if(rInfo.hidden===true&&String(v.eventType||'')!=='agent_message')continue;
        const fromBlocks=extractGenericRenderInfo(rInfo).markdown;
        const cleaned=cleanSubagentAssignmentText(fromBlocks||v.message||'');
        if(cleaned)return clipMobileText(cleaned,4096);
      }else if(c==='userInput'&&!fallbackUser){
        const txt=cleanSubagentAssignmentText(extractItemsPlainText(v.items)||v.userResponse||'');
        if(txt)fallbackUser=txt;
      }
    }
    return clipMobileText(fallbackUser,4096);
  }
  function extractSubagentResult(rawSteps,status,isSwarmWorker){
    const steps=Array.isArray(rawSteps)?rawSteps:[];
    let lastError='',lastPost='',lastSend='',lastNotify='',lastPlanner='';
    for(let i=steps.length-1;i>=0;i--){
      const st=steps[i];
      const c=String(st?.step?.case||'');
      const v=st?.step?.value||{};
      if(c==='errorMessage'&&!lastError){
        const errObj=v.error||v||{};
        const msg=String(errObj.userErrorMessage||errObj.shortError||errObj.message||'').trim();
        if(msg)lastError=msg;
      }else if(c==='generic'){
        const tn=String(st?.metadata?.toolCall?.name||'').trim().toLowerCase();
        if(tn==='post_message'&&!lastPost){
          const rawArg=typeof v.args?.text==='string'?v.args.text.trim():'';
          const fromRender=stripBlockquotePrefix(extractGenericRenderInfo(v.result?.stepRenderInfo).markdown);
          const rawRes=typeof v.result?.result==='string'?v.result.result.trim():'';
          const txt=rawArg||fromRender||rawRes;
          if(txt)lastPost=txt;
        }else if(tn==='send_message'&&!lastSend){
          const rawArg=String(v.args?.message||v.args?.text||'').trim();
          const fromRender=stripBlockquotePrefix(extractGenericRenderInfo(v.result?.stepRenderInfo).markdown);
          const rawRes=typeof v.result?.result==='string'?v.result.result.trim():'';
          const txt=rawArg||fromRender||rawRes;
          if(txt)lastSend=txt;
        }
      }else if(c==='notifyUser'&&!lastNotify){
        const txt=String(v.notificationContent||v.message||'').trim();
        if(txt)lastNotify=txt;
      }else if(c==='plannerResponse'&&!lastPlanner){
        const txt=String(v.modifiedResponse||v.response||'').trim();
        if(txt)lastPlanner=txt;
      }
      if(status==='failed'&&lastError)break;
      if(isSwarmWorker&&lastPost)break;
      if(!isSwarmWorker&&lastSend)break;
    }
    if(status==='failed'&&lastError)return clipMobileText(lastError,4096);
    const chosen=isSwarmWorker
      ?(lastPost||lastSend||lastNotify||lastPlanner)
      :(lastSend||lastNotify||lastPlanner||lastPost);
    return clipMobileText(chosen,4096);
  }
  function extractSubagentActivity(rawSteps,status){
    const steps=Array.isArray(rawSteps)?rawSteps:[];
    const isRunning=status==='running';
    let lastTool='';
    let activity='';
    const baseName=p=>String(p||'').replace(/\\/g,'/').split('/').filter(Boolean).pop()||String(p||'');
    for(let i=steps.length-1;i>=0;i--){
      const st=steps[i];
      if(!st)continue;
      const c=String(st.step?.case||'');
      const v=st.step?.value||{};
      if(c==='systemMessage'||c==='checkpoint')continue;
      if(c==='generic'){
        const tn=String(st.metadata?.toolCall?.name||'').trim();
        const lower=tn.toLowerCase();
        if(lower==='update_focus')continue;
        if(!isRunning&&lower==='swarm_wait')continue;
        const rInfo=extractGenericRenderInfo(v.result?.stepRenderInfo);
        if(!lastTool&&tn)lastTool=tn;
        if(!activity){
          const summary=String(v.args?.toolSummary||rInfo.title||v.args?.CommandLine||'').trim();
          activity=clipSubagentOneLine(summary||tn,80);
        }
      }else if(c==='viewFile'){
        const p=fileUriToLocalPath(v.absolutePathUri||'');
        if(!lastTool)lastTool='read_file';
        if(!activity)activity=clipSubagentOneLine(`${isRunning?'Reading':'Read'} ${baseName(p)||'file'}`,80);
      }else if(c==='codeAction'||c==='writeToFile'||c==='proposeCode'||c==='fileChange'){
        const editRes=v.actionResult?.result?.case==='edit'?v.actionResult.result.value:null;
        const specVal=v.actionSpec?.spec?.value||{};
        const uri=String(editRes?.absoluteUri||specVal?.path?.absoluteUri||specVal?.file?.absoluteUri||v.targetFile||v.absolutePathUri||v.uri||'');
        const p=fileUriToLocalPath(uri);
        if(!lastTool)lastTool='edit_file';
        if(!activity)activity=clipSubagentOneLine(`${isRunning?'Editing':'Edited'} ${baseName(p)||'file'}`,80);
      }else if(c==='runCommand'){
        const cmd=String(st.metadata?.toolSummary||v.commandLine||v.proposedCommandLine||'').trim();
        if(!lastTool)lastTool='run_command';
        if(!activity)activity=clipSubagentOneLine(`${isRunning?'Running':'Ran'} ${cmd||'command'}`,80);
      }else if(c==='grepSearch'){
        if(!lastTool)lastTool='grep_search';
        if(!activity)activity=clipSubagentOneLine(`${isRunning?'Searching':'Searched'} ${v.query||''}`,80);
      }else if(c==='find'||c==='listDirectory'){
        const p=fileUriToLocalPath(v.searchDirectory||v.directoryPathUri||'');
        if(!lastTool)lastTool=c;
        if(!activity)activity=clipSubagentOneLine(`${isRunning?'Scanning':'Scanned'} ${baseName(p)||'workspace'}`,80);
      }else if(c==='mcpTool'){
        const tn=String(v.toolCall?.name||v.serverName||'mcp').trim();
        if(!lastTool)lastTool=tn;
        if(!activity)activity=clipSubagentOneLine(`${isRunning?'Calling':'Called'} ${tn}`,80);
      }else if(c==='plannerResponse'){
        const tcs=Array.isArray(v.toolCalls)?v.toolCalls:[];
        if(!lastTool&&tcs.length){
          const cand=[...tcs].reverse().find(tc=>tc?.name&&tc.name!=='update_focus'&&(isRunning||tc.name!=='swarm_wait'));
          if(cand?.name)lastTool=String(cand.name);
        }
        if(!activity){
          const resp=String(v.modifiedResponse||v.response||'').trim();
          const stNum=protoNum(st.status,0);
          if(resp)activity=clipSubagentOneLine(resp,80);
          else if(isRunning&&(stNum===8||stNum===2)&&v.thinking)activity='Thinking...';
        }
      }else if(c==='errorMessage'&&!activity){
        const errObj=v.error||v||{};
        activity=clipSubagentOneLine(errObj.userErrorMessage||errObj.shortError||errObj.message||'Error',80);
      }
      if(lastTool&&activity)break;
    }
    return {lastTool,activity};
  }
  function countSubagentToolUses(rawSteps){
    let count=0;
    for(const st of Array.isArray(rawSteps)?rawSteps:[]){
      const c=String(st?.step?.case||'');
      if(!c||c==='userInput'||c==='plannerResponse'||c==='systemMessage'||c==='checkpoint'||c==='errorMessage'||c==='notifyUser')continue;
      if(c==='generic'){
        const tn=String(st?.metadata?.toolCall?.name||'').trim().toLowerCase();
        if(tn==='update_focus'||st?.step?.value?.result?.stepRenderInfo?.hidden===true)continue;
      }
      count++;
    }
    return count;
  }
  function shouldKeepSubagentStepForMobile(st){
    const c=String(st?.step?.case||'');
    if(!c||c==='systemMessage')return false;
    if(c==='generic'){
      const tn=String(st?.metadata?.toolCall?.name||'').trim().toLowerCase();
      if(tn==='update_focus')return false;
      if(st?.step?.value?.result?.stepRenderInfo?.hidden===true)return false;
    }
    return true;
  }
  async function mobileReadSubagents(cascadeId,{maxSubagents=8,maxSteps=80,includeSteps=true,knownVersions={}}={}){
    if(disposed)return {ok:false,unsupported:true,error:'适配器已卸载'};
    if(!validCascadeId(cascadeId))return {ok:false,error:'无效的会话 ID'};
    let svc=sendService;
    try{svc ||= service();}catch{}
    if(typeof svc?.getCascadeTrajectory!=='function'){
      return {ok:false,unsupported:true,cascadeId,error:'当前 Antigravity 客户端暂不支持读取子代理轨迹'};
    }
    const maxSub=Math.max(1,Math.min(24,Number(maxSubagents)||8));
    const maxSt=Math.max(1,Math.min(200,Number(maxSteps)||80));
    const wantSteps=includeSteps!==false;
    const knownMap=knownVersions&&typeof knownVersions==='object'?knownVersions:{};
    const summaries=store()?.getState?.()?.trajectorySummaries?.summaries||{};
    const allSubs=subagents(cascadeId);
    if(!allSubs.length)return {ok:true,cascadeId,subagents:[]};
    // Select up to maxSub subagents: running first, then most recently updated; output sorted stably.
    const ranked=allSubs.map(sub=>{
      const sum=summaries?.[sub.id]||null;
      const sumStCount=protoNum(sum?.stepCount,protoNum(sub.stepCount,0));
      const upd=protoTimestampMs(sum?.lastModifiedTime)||protoNum(sub.lastModifiedAtMs,0)||protoNum(sub.createdAtMs,0);
      const cre=protoTimestampMs(sum?.trajectoryMetadata?.createdAt||sum?.createdTime)||protoNum(sub.createdAtMs,0);
      const cachedSub=mobileSubagentCache.get(sub.id)||null;
      const cachedIdle=Boolean(cachedSub&&cachedSub.status!=='running'&&cachedSub.stepCount===sumStCount&&cachedSub.updatedAtMs===upd);
      const isRun=Boolean(!sum?.killed&&(isRunningSubagentCascadeStatus(sum?.status)||((sum?.notFullyIdle||sub.status==='running')&&!cachedIdle)));
      return {sub,sum,isRun,upd,cre};
    });
    ranked.sort((a,b)=>(a.isRun===b.isRun?0:(a.isRun?-1:1))||(b.upd-a.upd)||(a.cre-b.cre)||a.sub.id.localeCompare(b.sub.id));
    const selected=ranked.slice(0,maxSub);
    const catalog=buildMobileModelCatalog();
    const emptySubMap=new Map();

    const readOne=async ({sub,sum})=>{
      const subId=sub.id;
      const ident=extractSubagentIdentity(sub,sum);
      const parentCascadeId=String(sub.parentId||sum?.trajectoryMetadata?.parentConversationId||sum?.parentConversationId||cascadeId);
      const sumStepCount=protoNum(sum?.stepCount,protoNum(sub.stepCount,0));
      const sumStartedMs=protoTimestampMs(sum?.trajectoryMetadata?.createdAt||sum?.createdTime)||protoNum(sub.createdAtMs,0);
      const sumUpdatedMs=protoTimestampMs(sum?.lastModifiedTime)||protoNum(sub.lastModifiedAtMs,0)||sumStartedMs;
      const known=knownMap[subId]&&typeof knownMap[subId]==='object'?knownMap[subId]:null;
      const cached=mobileSubagentCache.get(subId)||null;
      const cachedSettled=Boolean(cached&&cached.status!=='running'&&cached.stepCount===sumStepCount&&cached.updatedAtMs===sumUpdatedMs);
      const sumRunning=Boolean(!sum?.killed&&(isRunningSubagentCascadeStatus(sum?.status)||(sum?.notFullyIdle&&!cachedSettled)));
      const sumFailed=Boolean(!sumRunning&&(sum?.status===5||sum?.hasError===true||protoNum(sum?.latestExecutorTerminationReason,0)===1));
      const fastStatus=cachedSettled?cached.status:(sumRunning?'running':(sumFailed?'failed':'succeeded'));

      // Zero-RPC fast skip when non-running and summary fingerprint matches knownVersions.
      if(
        known
        &&!sumRunning
        &&protoNum(known.stepCount,-1)===sumStepCount
        &&protoNum(known.updatedAtMs,-1)===sumUpdatedMs
        &&String(known.status||'')===fastStatus
      ){
        const baseMeta=cached&&cached.stepCount===sumStepCount&&cached.updatedAtMs===sumUpdatedMs
          ?cached
          :{
            id:subId,
            parentCascadeId,
            name:ident.name,
            role:ident.role,
            agentType:ident.agentType,
            description:ident.description,
            prompt:'',
            status:fastStatus,
            background:true,
            model:resolveSessionModelSelection(subId,catalog,null).label||'',
            startedAtMs:sumStartedMs,
            updatedAtMs:sumUpdatedMs,
            durationMs:sumStartedMs>0&&sumUpdatedMs>=sumStartedMs?(sumUpdatedMs-sumStartedMs):0,
            tokens:0,
            toolUses:0,
            lastTool:'',
            activity:'',
            result:'',
            stepCount:sumStepCount
          };
        return {...baseMeta,unchanged:true};
      }

      // Fetch subagent trajectory with per-call timeout guard.
      let trajData=null;
      let timer=null;
      try{
        trajData=await Promise.race([
          Promise.resolve(svc.getCascadeTrajectory({cascadeId:subId})),
          new Promise((_,rej)=>{timer=setTimeout(()=>rej(new Error('subagent trajectory timeout')),4000);})
        ]);
      }catch{
        trajData=null;
      }finally{
        if(timer)clearTimeout(timer);
      }

      const agentState=resolveAgentProvider(subId)?.getState?.()||null;
      if(!trajData){
        const fallbackStatus=cached?.status||fastStatus;
        const fallbackMeta={
          ...(cached||{}),
          id:subId,
          parentCascadeId,
          name:ident.name,
          role:ident.role,
          agentType:ident.agentType,
          description:ident.description,
          prompt:cached?.prompt||'',
          status:fallbackStatus,
          background:true,
          model:cached?.model||resolveSessionModelSelection(subId,catalog,null).label||'',
          startedAtMs:sumStartedMs||cached?.startedAtMs||0,
          updatedAtMs:sumUpdatedMs||cached?.updatedAtMs||0,
          durationMs:sumStartedMs>0&&sumUpdatedMs>=sumStartedMs?(sumUpdatedMs-sumStartedMs):(cached?.durationMs||0),
          tokens:cached?.tokens||0,
          toolUses:cached?.toolUses||0,
          lastTool:cached?.lastTool||'',
          activity:cached?.activity||'',
          result:cached?.result||'',
          stepCount:sumStepCount
        };
        return {...fallbackMeta,unchanged:false,...(wantSteps?{steps:[]}:{})};
      }

      const traj=trajData?.trajectory||{};
      const rawSteps=mergeLiveSliceSteps(Array.isArray(traj.steps)?traj.steps:[],agentState);
      const genMetas=[
        ...(Array.isArray(traj.generatorMetadata)?traj.generatorMetadata:[]),
        ...(Array.isArray(agentState?.trajectorySlice?.generatorMetadatasInSlice)?agentState.trajectorySlice.generatorMetadatasInSlice:[])
      ];
      const genMetaByStepIndex=new Map();
      let totalIn=0,totalOut=0,lastModelName='',lastModelEnum=0;
      for(const gm of genMetas){
        if(!gm)continue;
        if(Array.isArray(gm.stepIndices)){
          for(const idx of gm.stepIndices){
            const n=protoNum(idx,-1);
            if(n>=0)genMetaByStepIndex.set(n,gm);
          }
        }
        const chat=gm.metadata?.case==='chatModel'?gm.metadata.value:null;
        if(chat?.usage){
          totalIn+=protoNum(chat.usage.inputTokens,0);
          totalOut+=protoNum(chat.usage.outputTokens,0);
        }
        if(chat?.modelDisplayName)lastModelName=String(chat.modelDisplayName).trim();
        const mNum=protoNum(chat?.model||gm.plannerConfig?.planModel,0);
        if(mNum>0)lastModelEnum=mNum;
      }
      const tokens=(totalIn+totalOut)||protoNum(agentState?.contextWindowUsage?.estimatedTokensUsed,0);
      const selModel=resolveSessionModelSelection(subId,catalog,traj);
      const specModel=findModelInCatalog(catalog,protoNum(ident.spec?.model,0))?.label||'';
      const enumModel=lastModelEnum?findModelInCatalog(catalog,lastModelEnum)?.label||'':'';
      const model=lastModelName||enumModel||selModel.label||specModel||'';

      const status=resolveMobileSubagentStatus(sum,trajData,rawSteps,agentState);
      const stepCount=Math.max(sumStepCount,rawSteps.length);
      const firstStepMs=protoTimestampMs(rawSteps[0]?.metadata?.createdAt);
      const lastRaw=rawSteps.at(-1)||null;
      const lastStepMs=protoTimestampMs(lastRaw?.metadata?.completedAt||lastRaw?.metadata?.createdAt);
      const startedAtMs=sumStartedMs||firstStepMs||0;
      const updatedAtMs=Math.max(sumUpdatedMs,lastStepMs,startedAtMs);
      const durationMs=startedAtMs>0&&updatedAtMs>=startedAtMs?(updatedAtMs-startedAtMs):0;
      const prompt=extractSubagentPrompt(rawSteps,ident.spec);
      const result=extractSubagentResult(rawSteps,status,ident.isSwarmWorker);
      const {lastTool,activity}=extractSubagentActivity(rawSteps,status);
      const toolUses=countSubagentToolUses(rawSteps);

      const meta={
        id:subId,
        parentCascadeId,
        name:ident.name,
        role:ident.role,
        agentType:ident.agentType,
        description:ident.description,
        prompt,
        status,
        background:true,
        model,
        startedAtMs,
        updatedAtMs,
        durationMs,
        tokens,
        toolUses,
        lastTool,
        activity,
        result,
        stepCount
      };
      if(mobileSubagentCache.size>=128){
        const oldestKey=mobileSubagentCache.keys().next().value;
        if(oldestKey)mobileSubagentCache.delete(oldestKey);
      }
      mobileSubagentCache.set(subId,meta);

      // Post-fetch unchanged skip (non-running & identical version)
      if(
        known
        &&status!=='running'
        &&protoNum(known.stepCount,-1)===stepCount
        &&protoNum(known.updatedAtMs,-1)===updatedAtMs
        &&String(known.status||'')===status
      ){
        return {...meta,unchanged:true};
      }
      if(!wantSteps){
        return {...meta,unchanged:false};
      }
      const filtered=[];
      for(let i=0;i<rawSteps.length;i++){
        if(shouldKeepSubagentStepForMobile(rawSteps[i])){
          filtered.push({raw:rawSteps[i],origIdx:i});
        }
      }
      const tail=filtered.length>maxSt?filtered.slice(-maxSt):filtered;
      const steps=tail.map(({raw,origIdx})=>normalizeMobileStep(raw,origIdx,genMetaByStepIndex,emptySubMap,MOBILE_SUBAGENT_MAX_OUTPUT_CHARS));
      return {...meta,unchanged:false,steps};
    };

    // Run with bounded concurrency (4) to stay responsive even with many workers.
    const results=new Array(selected.length);
    let cursor=0;
    const workerCount=Math.min(4,selected.length);
    await Promise.all(Array.from({length:workerCount},async ()=>{
      while(cursor<selected.length){
        const idx=cursor++;
        results[idx]=await readOne(selected[idx]);
      }
    }));

    // Stable output ordering (startedAtMs asc -> name -> id) to avoid UI/digest jitter.
    const out=results.filter(Boolean).sort((a,b)=>
      ((a.startedAtMs||0)-(b.startedAtMs||0))
      ||String(a.name||'').localeCompare(String(b.name||''))
      ||String(a.id||'').localeCompare(String(b.id||''))
    );
    return {ok:true,cascadeId,subagents:out};
  }
  function activateConversationPane(cascadeId='') {
    if(!validCascadeId(cascadeId))return false;
    const st=store();
    if(!st?.dispatch)return false;
    try{
      const mcl=st.getState?.()?.multiConvoLayout;
      const root=mcl?.rootNode;
      let ids=[cascadeId];
      if(root&&root.type==='split'&&Array.isArray(root.children)){
        const leaves=[],walk=n=>{if(!n)return;if(n.type==='pane')leaves.push(n);else if(Array.isArray(n.children))n.children.forEach(walk);};
        walk(root);
        const focusId=mcl.focusedPaneId||leaves[0]?.id;
        if(leaves.length>1){
          const existing=leaves.find(p=>p.cascadeId===cascadeId);
          ids=existing?leaves.map(p=>p.cascadeId):leaves.map(p=>p.id===focusId?cascadeId:p.cascadeId);
        }
      }
      st.dispatch({type:'multiConvoLayout/setLayoutFromUrl',payload:{ids,focusedId:cascadeId,savedLayout:null}});
      st.dispatch({type:'conversation/setCascadeId',payload:{cascadeId}});
      return true;
    }catch{return false;}
  }
  // Wrap the shared native handler so paste, drop, and attach keep native permissions and limits.
  const mediaHandlerName=hookNames.composerMediaHandler;
  const originalMediaHandler=mediaHandlerName&&globalThis[mediaHandlerName];
  const mediaHandlers=new WeakMap();
  let imageCompactEnabled=false;
  let docCompactEnabled=false;
  const wrappedMediaHandler=function(...args){
    const native=originalMediaHandler.apply(this,args);
    if(typeof native?.handleMediaFiles!=='function'||typeof native.handleMediaPaste!=='function')return native;
    let handlers=mediaHandlers.get(native);
    if(handlers)return handlers;
    const slots=()=>Math.max(0,(args[4]??5)-args[1]);
    const compactor=()=>runtimeEnabled&&imageCompactEnabled&&!disposed&&globalThis.__agyInlineImages?.compactAttachment;
    const docCompactor=()=>runtimeEnabled&&docCompactEnabled&&!disposed&&globalThis.__agyLongPaste?.compactDocumentFile;
    const isDocEligible=file=>Boolean(docCompactor()&&globalThis.__agyLongPaste?.isCompactableDocument?.(file));
    const eligible=file=>['image/png','image/jpeg','image/webp'].includes(file?.type)
      && (args[5]==null || (args[5].get?.(file.type)===true&&args[5].get?.('image/webp')===true));
    handlers={...native,
      handleMediaFiles(files){
        const compact=compactor();
        const compactDoc=docCompactor();
        if((!compact&&!compactDoc)||!files?.length)return native.handleMediaFiles(files);
        const all=Array.from(files);
        const hasDocs=Boolean(compactDoc&&all.some(isDocEligible));
        const availSlots=slots();
        const hasImages=Boolean(compact&&availSlots&&all.slice(0,availSlots).some(eligible));
        if(!hasDocs&&!hasImages)return native.handleMediaFiles(files);
        if(!hasDocs){
          return Promise.all(all.slice(0,availSlots).map(file=>eligible(file)?compact(file,undefined,args[5]):file))
            .then(first=>native.handleMediaFiles(compactor()?[...first,...all.slice(first.length)]:all),()=>native.handleMediaFiles(all));
        }
        return (async()=>{
          const passthrough=[];
          for(const file of all){
            if(isDocEligible(file)){
              try{
                const res=await compactDoc(file,{nativeAttach:raw=>native.handleMediaFiles([raw]),supportedMimeTypes:args[5]});
                if(res?.handled)continue;
              }catch{}
            }
            passthrough.push(file);
          }
          if(!passthrough.length)return;
          const imgCompact=compactor();
          const remSlots=slots();
          if(!imgCompact||!remSlots||!passthrough.slice(0,remSlots).some(eligible))return native.handleMediaFiles(passthrough);
          const first=await Promise.all(passthrough.slice(0,remSlots).map(file=>eligible(file)?imgCompact(file,undefined,args[5]):file)).catch(()=>passthrough.slice(0,remSlots));
          return native.handleMediaFiles(compactor()?[...first,...passthrough.slice(first.length)]:passthrough);
        })();
      },
      async handleMediaPaste(item){
        const compact=compactor();
        const compactDoc=docCompactor();
        if((!compact&&!compactDoc)||item?.webkitGetAsEntry?.()?.isDirectory)return native.handleMediaPaste(item);
        const file=item?.getAsFile?.();
        if(isDocEligible(file)){
          try{
            const res=await compactDoc(file,{nativeAttach:raw=>native.handleMediaFiles([raw]),supportedMimeTypes:args[5]});
            if(res?.handled)return;
          }catch{}
          return native.handleMediaPaste({getAsFile:()=>file});
        }
        if(!compact||!slots()||!eligible(file))return native.handleMediaPaste(item);
        // The clipboard item may no longer be readable after awaiting the conversion.
        let output=file;
        try{output=await compact(file,undefined,args[5]);}catch{}
        return output!==file&&compactor()?native.handleMediaFiles([output]):native.handleMediaPaste({getAsFile:()=>file});
      }
    };
    mediaHandlers.set(native,handlers);
    return handlers;
  };
  if(typeof originalMediaHandler==='function')globalThis[mediaHandlerName]=wrappedMediaHandler;
  // Queued messages live in Antigravity's agent state (server side). The native card exposes no reorder action,
  // so a reorder is "remove the affected tail, then re-enqueue it in the new order" through the same native paths
  // the card itself uses (applyOptimisticRemoveQueuedMessage + deleteAgentMessage, then sendMessage).
  const queueReorderBusy=new Set();
  function queuedCardState(card){
    const rows=[...(card?.querySelectorAll?.('[data-queued-msg-id]')||[])];
    const domIds=rows.map(row=>row.dataset?.queuedMsgId??row.getAttribute?.('data-queued-msg-id')??'');
    for(let node=fiber(card);node;node=node.return){
      for(const candidate of [node,node.alternate]){
        const props=candidate?.memoizedProps;
        if(props&&Array.isArray(props.pendingUserInputs)&&typeof props.cascadeId==='string'){
          const ids=props.pendingUserInputs.map(entry=>entry?.msgId);
          if(ids.length===domIds.length&&ids.every((id,index)=>id===domIds[index]))return {cascadeId:props.cascadeId,entries:props.pendingUserInputs,ids};
        }
      }
    }
    return null;
  }
  function queueReorderContexts(card,cascadeId){
    const list=providers(card);
    const opt=list.find(p=>typeof p.value?.applyOptimisticRemoveQueuedMessage==='function'&&typeof p.value?.resolveAgentMsgId==='function'&&typeof p.value?.cancelUnsentQueuedMessage==='function')?.value;
    const svc=list.find(p=>typeof p.value?.deleteAgentMessage==='function')?.value;
    const isChat=value=>typeof value?.sendMessage==='function'&&Boolean(value.stepHandler||value.inputBoxRef);
    let chat=list.find(p=>isChat(p.value))?.value;
    if(!chat&&typeof document!=='undefined'){
      for(const el of document.querySelectorAll?.('.surface-composer-card,[data-testid="agent-input-box"]')||[]){
        const value=providers(el).find(p=>isChat(p.value))?.value;
        const ctxCid=value?.cascadeContext?.state?.conversationId||'';
        if(value&&ctxCid===cascadeId){chat=value;break;}
      }
    }
    return {opt,svc,chat};
  }
  async function removeQueuedEntry(ctx,cascadeId,entry){
    const hide=ctx.opt.applyOptimisticRemoveQueuedMessage(cascadeId,entry.msgId);
    if(!hide)return {ok:false,reason:'busy'};
    try{
      if(ctx.opt.cancelUnsentQueuedMessage(entry.msgId))return {ok:true};
      let timer;
      const real=await Promise.race([
        Promise.resolve(ctx.opt.resolveAgentMsgId(entry.msgId)).catch(()=>null),
        new Promise(resolve=>{timer=setTimeout(()=>resolve(null),5000);})
      ]);
      clearTimeout(timer);
      if(!real)throw new Error('queued message is not synced yet');
      await ctx.svc.deleteAgentMessage({messageId:real,recipient:cascadeId});
      return {ok:true};
    }catch(error){
      try{hide.dispose?.();}catch{}
      return {ok:false,reason:'delete_failed',error:String(error?.message||error)};
    }
  }
  async function enqueueQueuedEntry(chat,cascadeId,entry){
    const step=entry?.step||{};
    const payload={type:1,cascadeId,items:step.items||[],media:step.media||[],source:'inlineCard',
      commentOverrides:{artifactComments:step.artifactComments||[],fileDiffComments:step.fileDiffComments||[],fileComments:step.fileComments||[]}};
    if(entry?.deliveryStrategy!=null)payload.deliveryStrategy=entry.deliveryStrategy;
    if(Array.isArray(step.tags)&&step.tags.length)payload.tags=[...step.tags];
    // Stored items already went through the request hooks once: bypass them so nothing is injected twice.
    const bypass=!keepAliveSendingCid;
    if(bypass)keepAliveSendingCid=cascadeId;
    try{
      const res=await chat.sendMessage(payload);
      if(res&&typeof res==='object'&&res.status&&res.status!=='sent')return {ok:false,error:String(res.error?.message||res.status)};
      return {ok:true};
    }catch(error){
      return {ok:false,error:String(error?.message||error)};
    }finally{
      if(bypass)keepAliveSendingCid='';
    }
  }
  async function reorderQueuedMessages(card,{from,to,ids}={}){
    if(disposed)return {ok:false,reason:'unsupported'};
    const state=queuedCardState(card);
    if(!state)return {ok:false,reason:'stale'};
    const count=state.entries.length;
    if(!Number.isInteger(from)||!Number.isInteger(to)||from<0||to<0||from>=count||to>=count)return {ok:false,reason:'invalid'};
    if(Array.isArray(ids)&&(ids.length!==count||ids.some((id,index)=>id!==state.ids[index])))return {ok:false,reason:'stale'};
    if(from===to)return {ok:true,noop:true};
    const {cascadeId}=state;
    const ctx=queueReorderContexts(card,cascadeId);
    if(!ctx.opt||!ctx.svc||!ctx.chat)return {ok:false,reason:'unsupported'};
    if(queueReorderBusy.has(cascadeId))return {ok:false,reason:'busy'};
    queueReorderBusy.add(cascadeId);
    try{
      return await reorderQueuedEntriesCore({
        entries:state.entries,
        from,
        to,
        removeEntry:entry=>removeQueuedEntry(ctx,cascadeId,entry),
        enqueueEntry:entry=>enqueueQueuedEntry(ctx.chat,cascadeId,entry)
      });
    }finally{
      queueReorderBusy.delete(cascadeId);
    }
  }
  async function syncMcpServers(refresh=false,serverName=''){
    let svc=null;
    try{svc=(globalThis.__agyNativeAdapter?.service||service)();}catch{}
    if(!svc)return null;
    let refreshed=false;
    if(refresh&&typeof svc.refreshMcpServers==='function'){
      // Name one server: a bare {} restarts every MCP server (about 20 s, and running turns lose their tools).
      await svc.refreshMcpServers(serverName?{serverName,shallow:false}:{});
      refreshed=true;
    }
    if(typeof svc.getMcpServerStates!=='function')return refreshed?[]:null;
    const res=await svc.getMcpServerStates({});
    const list=Array.isArray(res?.states)?res.states:(Array.isArray(res?.response?.states)?res.response.states:null);
    if(!list)return refreshed?[]:null;
    return list.map(st=>({
      serverName:String(st?.spec?.serverName||''),
      disabled:Boolean(st?.spec?.disabled),
      ready:st?.status===2||st?.status==='MCP_SERVER_STATUS_READY',
      failed:st?.status===3||st?.status==='MCP_SERVER_STATUS_ERROR',
      error:typeof st?.error==='string'?st.error.trim():'',
      toolCount:Array.isArray(st?.tools)?st.tools.length:null
    }));
  }
  globalThis.__agyNativeAdapter = { version,buildHash,get active(){return !disposed;},get stageUpdates(){return runtimeEnabled&&stageUpdatesEnabled;},get pendingEdit(){return pendingEdit;},get keepAliveInFlight(){return keepAliveInFlightCid;},onEditChange,onGoalDetected,beginEdit,suspendEdit,resumeEdit,getSuspendedEdit,clearSuspendedEdits,editDraftSnapshots,cancelEdit,cancelInvocation,resumeGoalInvocation,sendChatMessage,ensureRequestHook,fiber, providers, service, authService, cloudCodeService, retrieveUserQuotaSummary, startAccountLogin,loginUrl,onLoginUrlChange,cancelAccountLogin, wrap, store, router, overview, canToggleAuxPane, toggleAuxPane, openMaxSidecarPane, capabilities, executionState, unreadCount, workspaceUri, recentWorkspaces, sidebarProjects, movableProjects, conversationProjectId, isMovableConversation, applySingleProjectMove, applyProjectOverrides, btwTreeSnapshot, hydrateBtwSummaries, setBtwSubtree, setBtwPersistenceHooks, setBtwTreeState, archiveBtwConversation, deleteBtwConversation, detachBtwConversation, activateConversationPane, projectIdFromElement, createNativeProject, setCustomSidePanel, conversationDirectory, unarchiveConversations, deleteConversations, subagents, openSubagent, composerCascadeId, fileTreeEntry, findComposer, isNestedComposer, getComposerText, setComposerText, attachFileToComposer, attachConversationToComposer, setEnabled, setContextLimit, setStageUpdates,   setGoalBar, setPrefixLock, setCacheKeepAlive, getFrozenPlannerSnapshot, isConversationIdleForKeepAlive, canKeepAliveBackground, sendKeepAlivePing, sendBackgroundCompact, setInlineImages, setInlineImagesLanguage, setConversationGoal, setSidebarProjectLimit, setSidebarProjectPin, setSidebarEmptyProjects, setSidebarDrawers, setSidebarFoldState, sidebarDrawerSnapshot, useConversationProjectPin, installPage, fork, forkViaSideQuestion, forkPoint, nextBranchTitle, renameForkedConversation, userMessage, userMessageText,finalResponseText, navigateTurn, replaceText, editAndResend, reorderQueuedMessages,
    updateConversationAnnotations,fileMentionScope,liveContextUsage,mountedAgentProviders,onAgentStateChange,syncComposerActivityWatchers,languageServerBusy,syncMcpServers,conversations,
    mobileListWorkspace,mobileReadSession,mobileSendMessage,mobileAnswerInteraction,mobileStartPlan,mobileChoose,mobileMutateSession,
    mobileManageQueue,mobileRewindPlan,mobileEditMessage,mobileGetQuota,mobileCreateConversation:createConversation,
    mobileResolveChanges,mobileReadTaskOutput,mobileStopTask,mobileReadSubagents,
    setImageCompact(enabled){imageCompactEnabled=enabled===true;},
    setDocCompact(enabled){docCompactEnabled=enabled===true;},
    dispose(){disposed=true;cachedGlobalPermissionPreset='';cachedGlobalPermissionFetchedAt=0;globalPermissionFetchInFlight=null;cachedMobileStepDecoder=null;cachedProjectEnvConfigSchema=null;cachedGitDiscardSchema=null;keptFileChanges.clear();mobileTaskMetaByCid.clear();mobileSubagentCache.clear();for(const w of composerWatchers.values())w.dispose();composerWatchers.clear();agentChangeListeners.clear();if(mediaHandlerName&&globalThis[mediaHandlerName]===wrappedMediaHandler)globalThis[mediaHandlerName]=originalMediaHandler;keepAliveInFlightCid='';keepAliveSendingCid='';frozenPlannerSnapshots.clear();lastRequestTemplates.clear();latestRequestTemplate=null;globalThis.__agyInlineImages?.dispose?.();if(typeof stopPinStorageWatch==='function')stopPinStorageWatch();else stopPinStorageWatch?.dispose?.();for(const [cid,entry] of activeProjectMoveRequests){try{store()?.dispatch?.({type:'trajectorySummaries/dropOptimisticAnnotationBatch',payload:{cascadeIds:[cid],requestId:entry.requestId}});}catch{}}activeProjectMoveRequests.clear();syncedBtwSummarySig.clear();btwArchivedSet.clear();btwDeletedSet.clear();btwPersistenceHooks=null;btwDiskMeta={};sidebarCollapsedProjects.clear();sidebarExpandedProjects.clear();sidebarProjectCounts.clear();sidebarLoosePinnedCount=0;sidebarForceExpandAll=false;sidebarDrawersEnabled=false;clearCustomSidePanels();suspendedEdits.clear();conversationGoals.clear();goalDetectListeners.clear();cancelEdit({restoreDraft:false});editListeners.clear();if(sendService&&originalSend)sendService.sendUserCascadeMessage=originalSend;if(originalResolve)globalThis[hookNames.resolve]=originalResolve;if(originalScopePill&&hookNames.contextScopePill&&globalThis[hookNames.contextScopePill]===wrappedScopePill)globalThis[hookNames.contextScopePill]=originalScopePill;if(originalSegmentRender&&globalThis[hookNames.segment]===stageSegmentRender)globalThis[hookNames.segment]=originalSegmentRender;let sidebarRestored=false;if(originalSidebarItems&&hookNames.sidebarItems&&globalThis[hookNames.sidebarItems]===wrappedSidebarItems){globalThis[hookNames.sidebarItems]=originalSidebarItems;sidebarRestored=true;}if(originalSidebarData&&hookNames.sidebarData&&globalThis[hookNames.sidebarData]===wrappedSidebarData){globalThis[hookNames.sidebarData]=originalSidebarData;sidebarRestored=true;}if(originalProjectHeader&&hookNames.projectHeader&&globalThis[hookNames.projectHeader]===wrappedProjectHeader){globalThis[hookNames.projectHeader]=originalProjectHeader;sidebarRestored=true;}if(sidebarRestored)refreshSidebarList();} };
})();

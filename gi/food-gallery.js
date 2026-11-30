"use strict";

let foodCache;
let curveFilter = "";

function matchesCurveFilter(group, filter) {
  if (filter==="measured") return group.series.length>0;
  if (filter==="paired") return Boolean(group.pair);
  if (filter==="complete") {
    return Boolean(group.pair && group.pair.every(({row,study})=>
      [60,120].every(minute=>Number.isFinite(row.mean[study.minutes.indexOf(minute)]))));
  }
  return true;
}

const foodKey = row => normalized(row.en || row.zh);
const foodName = row => displayFoodName(row,english);
const numberText = n => n.toLocaleString(english ? "en-US" : "zh-CN");

function foodCatalogue() {
  const records = catalogRows();
  if (foodCache?.records === records) return foodCache;
  const groups = new Map();
  function ensure(key, row) {
    if (!groups.has(key)) groups.set(key, {key, en:row.en, zh:row.zh, rows:[], series:[], terms:[]});
    const group = groups.get(key);
    if (!group.zh && row.zh) group.zh = row.zh;
    return group;
  }
  const studies = curvesByStudy();
  const verifiedWorkbookKeys = new Map(studies.flatMap(study=>study.foods.filter(f=>f.internationalItem).map(f=>[f.internationalItem,foodKey(f)])));
  const henryKeys = new Map();
  for (const row of records) {
    const key = (row.source===intlId && verifiedWorkbookKeys.get(row.item)) || foodKey(row);
    const group = ensure(key, row);
    group.rows.push(row);
    group.terms.push(row.search);
    if (row.source === "henry") henryKeys.set(row.row, key);
  }
  for (const study of studies) {
    for (const row of study.foods) {
      const key = henryKeys.get(row.henryRow) || foodKey(row);
      const group = ensure(key, row);
      group.series.push({row, study});
      group.terms.push(row.en, row.zh, study.en, study.zh, tagsFor(row.en));
    }
  }
  for (const {normal,t2d} of simFoods(studies)) {
    if (!normal || !t2d || normal.study.url!==t2d.study.url || normal.row.portionEn!==t2d.row.portionEn) continue;
    const group=groups.get(henryKeys.get(normal.row.henryRow) || foodKey(normal.row));
    if (group.series.some(e=>e.row===t2d.row && e.study===t2d.study)) group.pair=[normal,t2d];
  }
  const photos = window.atlasFoodPhotos || {};
  for (const group of groups.values()) {
    const labels = [...group.series.flatMap(({row})=>[row.en,row.zh]),group.en,group.zh];
    group.photo = labels.map(label=>photos[label]).find(Boolean) || window.atlasPhotoForFood?.(group);
    group.category = browseCategory(group);
    group.search = normalized([...group.terms,displayFoodName(group,false),displayFoodName(group,true)].filter(Boolean).join(" "));
    delete group.terms;
  }
  foodCache = {records, groups};
  return foodCache;
}

function previewCurve(entries) {
  const paired=entries.length===2;
  const series=entries.map(({row,study,cohort})=>({
    study, cohort, times:study.minutes, changes:row.mean.map(v=>v-row.mean[0])
  }));
  const all=series.flatMap(s=>s.changes);
  const low=Math.min(-1,Math.floor(Math.min(...all))), high=Math.max(5,Math.ceil(Math.max(...all)));
  const x=m=>2+196*m/120;
  const y=v=>3+56*(high-v)/(high-low);
  const label=series.map(({study,cohort,times,changes})=>
    (paired?simCohortLabel(cohort)+' · ':'')+titleOf(study)+' · '+t("较餐前变化","Change from baseline")+' (mmol/L) · '+
      times.map((m,i)=>m+' min: '+changes[i].toFixed(1)).join(', ')).join(' / ');
  const guide=v=>'<span class="miniTick" style="top:'+((y(v)/62)*100)+'%">'+(v>0?'+':'')+v+'</span>';
  const lines=series.map(({changes,times,cohort})=>{
    const points=changes.map((v,i)=>x(times[i]).toFixed(2)+','+y(v).toFixed(2)).join(' ');
    const dots=changes.map((v,i)=>'<circle cx="'+x(times[i])+'" cy="'+y(v)+'" r="'+(cohort==='t2d'&&paired?2.9:1.8)+'"/>').join('');
    return '<g class="miniSeries '+(paired?cohort:'single')+'">'+
      (times.length>2?'<polyline points="'+points+'"/>':'')+dots+'</g>';
  }).join('');
  const upperTick=high-1;
  const readings=paired?series.map(({cohort,times,changes})=>{
    const name=cohort==='normal'?t("无糖尿病","No diabetes"):t("2型糖尿病","Type 2");
    const values=[60,120].map(m=>{
      const i=times.indexOf(m);
      if(i<0) return '<span title="'+t("原文未报告","Unreported")+'" aria-label="'+t("原文未报告","Unreported")+'">—</span>';
      const rounded=Number(changes[i].toFixed(1));
      return '<span>'+(rounded>0?'+':'')+rounded.toFixed(1)+'</span>';
    }).join('');
    return '<span class="cohortReadings '+cohort+'"><span class="cohortName">'+name+'</span>'+values+'</span>';
  }).join(''):'';
  return '<span class="miniChart'+(paired?' pairedPreview':'')+'">'+
    '<span class="miniScale" aria-hidden="true">'+guide(upperTick)+guide(0)+'</span>'+
    '<svg viewBox="0 0 200 62" preserveAspectRatio="none" role="img" aria-label="'+esc(label)+'" focusable="false"><title>'+esc(label)+'</title>'+
    [upperTick,upperTick/2,0].map(v=>'<line class="miniGuide" x1="2" x2="198" y1="'+y(v)+'" y2="'+y(v)+'"/>').join('')+
    lines+'</svg>'+(paired?'<span class="miniReadout">':'')+'<span class="miniTime"><span>'+t("餐前","Start")+'</span><span>'+t("1 小时","1 h")+'</span><span>'+t("2 小时","2 h")+'</span></span>'+
    readings+(paired?'</span>':'')+'</span>';
}

let gapTrendFilter="";
let minGapChange=0;
function supportsChangeMinimum(trend) {
  return trend==="both" || trend==="widened" || trend==="narrowed";
}
const gapTrendLabels={"":["全部","All"],both:["扩大和缩小","Both directions"],widened:["扩大","Widened"],narrowed:["缩小","Narrowed"],unchanged:["持平","Unchanged"]};
const gapMinutes={gap1h:60, gap2h:120};

// Catalogue pairs are ordered [without diabetes, type 2 diabetes].
function signedRiseGap(pair, minute) {
  const [normal,t2d]=pair.map(({row,study})=>
    row.mean[study.minutes.indexOf(minute)]-row.mean[study.minutes.indexOf(0)]);
  return Number((t2d-normal).toFixed(10));
}

function formatGap(magnitude) {
  return magnitude>0 && magnitude<0.05?"&lt;0.1":magnitude.toFixed(1);
}

function hourlyGapSummary(gaps, sortMinute) {
  const change=gaps.change;
  let trend=t("差距持平","Gap unchanged");
  if(change!==0) {
    const verb=change>0?t("差距扩大了 ","Gap widened by "):t("差距缩小了 ","Gap narrowed by ");
    trend=verb+formatGap(Math.abs(change))+" mmol/L";
  }
  const columns=[60,120].map(minute=>{
    const signed=gaps[minute],hour=minute/60;
    const higher=signed>0?t("2型组较大","Type 2 higher"):
      signed<0?t("无糖尿病组较大","Non-diabetic higher"):t("两组相同","Equal rises");
    return '<span class="gapColumn'+(minute===sortMinute?' gapSelected':'')+'"><small>'+
      t(hour+" 小时",hour+" h")+'</small><strong>'+formatGap(Math.abs(signed))+'</strong><small>'+higher+'</small></span>';
  }).join("");
  return '<span class="riseGap"><span>'+t("升幅差距","Rise gap")+' (mmol/L)</span><span class="gapColumns">'+
    columns+'</span><span class="gapTrend'+(gapTrendFilter==="both"?(change>0?" gapWidened":" gapNarrowed"):"")+'">'+trend+'</span></span>';
}

const giBands={low:["低","Low"],medium:["中","Medium"],high:["高","High"]};
const giFilterLabels={
  "":["不限","Any"],
  ...Object.fromEntries(Object.entries(giBands).map(([key,labels])=>[key,labels.map(label=>label+" GI")])),
  mixed:["跨等级","Multiple GI bands"],
  missing:["暂无 GI 数值","No numeric GI"]
};
let selectedGiBand="";
function giBandKey(value) {
  if(value<=55) return "low";
  if(value<70) return "medium";
  return "high";
}
function giBand(value) {return t(...giBands[giBandKey(value)]);}

function giGuide() {
  return '<details class="giGuide"><summary>'+t("怎么看升糖指数（GI）？","How to read the glycemic index (GI)")+'</summary><p>'+
    t("把葡萄糖定为 100。吃下相同量的可利用碳水化合物后，研究者比较约两小时内的血糖反应，同时考虑血糖升高多少、持续多久。例如，GI 50 表示受试者的平均相对反应约为葡萄糖的一半。个人餐后血糖还取决于食用份量等因素。","Glucose is the reference at 100. GI compares the area under the rise in blood glucose over about two hours after equal amounts of available carbohydrate. A GI of 50 means the average relative response was about half that of glucose. Your glucose level also depends on portion size and other factors.")+
    '</p><p>'+t("低：55 及以下　·　中：大于 55 且小于 70　·　高：70 及以上","Low: 55 or below · Medium: above 55 and below 70 · High: 70 or above")+' · '+
    link("https://glycemicindex.com/faqs/",t("悉尼大学测定方法","University of Sydney testing method"))+'</p></details>';
}

function foodCard(group, rows, minute, gaps) {
  const values=rows.map(r=>r.gi).filter(Number.isFinite);
  const min=Math.min(...values), max=Math.max(...values);
  const range=values.length?(min===max?String(min):min+'–'+max):'';
  const band=values.length?(giBand(min)===giBand(max)?giBand(min):giBand(min)+"–"+giBand(max)):"";
  const photo=group.photo?'<img class="tilePhoto" loading="lazy" decoding="async" alt="" src="'+esc(group.photo.src)+'">':'';
  const first=group.series[0];
  const badge=first&&range?'<span class="tileGiBadge">GI '+esc(range)+" · "+band+'</span>':'';
  let visual;
  if(first) {
    visual=previewCurve(group.pair || [first]);
    if(gaps) visual='<span class="rankedPreview">'+visual+hourlyGapSummary(gaps,minute)+'</span>';
  } else if(range) {
    const floor=Math.min(0,min), ceiling=Math.max(100,max);
    const left=100*(min-floor)/(ceiling-floor), width=100*(max-min)/(ceiling-floor);
    visual='<span class="giSummary"><span class="giHeadline"><span>'+t("升糖指数","GI")+' · '+band+'</span><b>'+esc(range)+'</b></span>'+
      '<span class="giTrack" aria-hidden="true"><i style="left:'+left+'%;width:'+width+'%"></i></span>'+
      '<span class="giEnds" aria-hidden="true"><span>'+floor+'</span><span>'+ceiling+'</span></span></span>';
  } else {
    visual='<span class="giSummary giGrouped">'+t("查看 GI 分组结果","View GI group results")+'</span>';
  }
  if(values.length && giBandKey(min)!==giBandKey(max)) {
    const spread=Number((max-min).toFixed(10));
    visual='<span class="mixedGiSummary">'+visual+'<small>'+t("最高与最低相差 "+spread+" 个 GI 点","Highest and lowest differ by "+spread+" GI points")+'</small></span>';
  }
  return '<button type="button" class="foodTile" aria-haspopup="dialog" data-open-food="'+esc(group.key)+'">'+
    '<span class="tileHead">'+photo+'<span class="tileName">'+esc(foodName(group))+'</span>'+badge+'</span>'+visual+'</button>';
}

let selectedCategory = "all";
let displayStyle = "cards";
function giView() {
  const requestedKey=new URL(location.href).searchParams.get("food");
  const missingRequest=requestedKey && !foodCatalogue().groups.has(requestedKey);
  const regionsUsed = new Set(catalogRows().flatMap(r=>[r.region,r.country]).filter(Boolean));
  const regionOptions = [...regionsUsed].sort().map(k=>'<option value="'+esc(k)+'">'+esc(regionName(k))+'</option>').join("");
  const groups=[...foodCatalogue().groups.values()];
  const options=[["all",t("全部类别","All categories"),groups.length],...Object.keys(foodCategories).map(id=>[id,categoryName(id),groups.filter(g=>g.category===id).length]).filter(x=>x[2])];
  const curveChoices=[
    ["allFoods","",t("全部记录","All records")],
    ["curveFoods","measured",t("有餐后实测","Measured after eating")],
    ["pairedFoods","paired",t("只看双组对比","Both groups")],
    ["completeFoods","complete",t("双组 1、2 小时齐全","Both groups at 1 & 2 h")]
  ];
  const curveButtons=curveChoices.map(([id,filter,label])=>
    '<button type="button" id="'+id+'" data-curve-filter="'+filter+'">'+esc(label)+'</button>').join("");
  $("work").innerHTML='<div class="atlasLayout"><aside class="categoryRail"><h2>'+t("食物分类","Food categories")+'</h2><div class="catMenu">'+options.map(([id,label,count])=>'<button type="button" data-category="'+id+'" aria-pressed="'+(id===selectedCategory)+'"><span>'+label+'</span><small>'+numberText(count)+'</small></button>').join("")+'</div>'+
    '<label class="catMobile">'+t("分类浏览","Browse by category")+' <select id="categorySelect">'+options.map(([id,label,count])=>'<option value="'+id+'">'+label+' ('+count+')</option>').join("")+'</select></label></aside>'+
    '<section class="catalogPanel"><div class="resultHeading"><h2 id="groupHeading"></h2><div class="viewSwitch"><button id="cardMode">'+t("卡片","Cards")+'</button><button id="listMode">'+t("列表","List")+'</button></div></div>'+
    '<div id="giBandFilters" class="foodTools" role="group" aria-label="'+t("按 GI 等级筛选","Filter by GI band")+'"><span>'+t("GI 等级","GI band")+'</span>'+
    Object.entries(giFilterLabels).map(([key,labels])=>'<button type="button" data-gi-band="'+key+'">'+t(...labels)+' <span data-band-count="'+key+'"></span></button>').join("")+'</div>'+
    '<p id="giBandNote" class="chartKey" hidden></p>'+
    (missingRequest?'<p class="foodSource">'+t("此名称未收录在当前目录。如来自国际研究工作簿，请先载入下方的扩展检索。","This name is unavailable in the current catalogue. For international entries, load the workbook below.")+'</p>':"")+
    '<div class="foodTools">'+curveButtons+'<button id="evaluatedFoods"></button><details class="foodFilterPanel"><summary>'+t("来源与排序","Sources & sorting")+'</summary><div class="foodTools">'+
    '<select id="giSource" aria-label="'+t("GI 来源","GI source")+'"><option value="all">'+t("所有 GI 来源","All GI sources")+'</option>'+sourceOptions()+'</select>'+
    '<select id="giRegion" aria-label="'+t("地区","Region")+'"><option value="">'+t("全部 GI 地区","All GI regions")+'</option>'+regionOptions+'</select>'+
    '<span id="usualSort"><label id="sortLabel"><span>'+t("排序","Sort by")+'</span> <select id="sort" aria-label="'+t("排序","Sort by")+'">'+
    '<option value="change">'+t("差距变化幅度：从大到小","Gap change · largest first")+'</option>'+
    '<option value="gap1h">'+t("1 小时升幅差距：从大到小","1 h rise gap · largest first")+'</option><option value="gap2h">'+t("2 小时升幅差距：从大到小","2 h rise gap · largest first")+'</option>'+
    '<option value="source">'+t("实测曲线优先","Measured curves first")+'</option><option value="asc">'+t("GI 从低到高（按最低值）","GI: low to high (by minimum)")+'</option><option value="desc">'+t("最高 GI 降序","Highest GI first")+'</option></select></label></span></div></details><button id="clearFilters">'+t("清除筛选","Clear filters")+'</button></div>'+
    '<div id="gapTrendFilters" class="foodTools" role="group" aria-label="'+t("1 到 2 小时的差距变化","Gap change from 1 to 2 hours")+'" hidden><span>'+t("差距变化","Gap change")+'</span>'+
    Object.keys(gapTrendLabels).map(key=>'<button type="button" data-gap-trend="'+key+'"></button>').join("")+'</div>'+
    '<div id="gapThreshold" class="foodTools" role="group" aria-label="'+t("变化幅度下限","Minimum change magnitude")+'" hidden>'+
    '<button type="button" data-min-change="0">'+t("不限幅度","Any magnitude")+'</button><button type="button" data-min-change="1">'+t("至少 1 mmol/L","At least 1 mmol/L")+'</button>'+
    '<label for="minChange">'+t("自定义下限","Custom minimum")+' <input id="minChange" type="number" inputmode="decimal" min="0" step="any" placeholder="0" aria-describedby="minChangeUnit minChangeError"> <span id="minChangeUnit">mmol/L</span></label>'+
    '<span id="minChangeError" role="status"></span></div>'+
    '<div id="completeSort" class="foodTools" hidden></div>'+
    '<div class="foodBar"><span id="giCount" role="status"></span><div class="foodPager"><label>'+t("每页 ","Per page ")+'<select id="pageSize">'+[60,120,240].map(n=>'<option>'+n+'</option>').join("")+'</select></label><span id="topPager"></span></div></div>'+
    giGuide()+'<p id="chartKey" class="chartKey"></p>'+
    '<div id="foodGrid" class="foodGrid"></div><div class="foodBar"><span class="foodLegend">'+t("GI 以葡萄糖为 100。","GI uses glucose = 100.")+'</span><div id="bottomPager" class="foodPager"></div></div></section></div>'+
    '<details id="workbookRail" class="sourceRail"><summary>'+t("扩展检索 · 国际 GI 工作簿","Extended search · International GI workbook")+'</summary><div id="importer" class="importBar"></div></details>';
  $("giBandFilters").onclick=e=>{
    const button=e.target.closest("[data-gi-band]");
    if(!button) return;
    selectedGiBand=button.dataset.giBand;
    if(selectedGiBand) sortBy=selectedGiBand==="missing"?"source":"asc";
    listing.page=0;
    giResults();
  };
  $("gapTrendFilters").onclick=e=>{
    const button=e.target.closest("[data-gap-trend]");
    if(!button) return;
    if(button.dataset.gapTrend==="both" && gapTrendFilter!=="both" && !minGapChange) minGapChange=1;
    gapTrendFilter=button.dataset.gapTrend;
    if(gapTrendFilter) sortBy="change";
    listing.page=0;
    giResults();
  };
  const thresholdInput=$("minChange");
  const updateMinimum=value=>{
    minGapChange=value;
    listing.page=0;
    sortBy="change";
    giResults();
  };
  $("gapThreshold").onclick=e=>{
    const preset=e.target.closest("[data-min-change]");
    if(!preset) return;
    const value=Number(preset.dataset.minChange);
    thresholdInput.value=value || "";
    updateMinimum(value);
  };
  thresholdInput.oninput=()=>{
    if(!thresholdInput.validity.valid) {
      thresholdInput.setAttribute("aria-invalid","true");
      $("minChangeError").textContent=t("请输入非负数。","Enter a nonnegative number.");
      return;
    }
    thresholdInput.removeAttribute("aria-invalid");
    $("minChangeError").textContent="";
    updateMinimum(thresholdInput.valueAsNumber || 0);
  };
  thresholdInput.onblur=()=>{
    thresholdInput.value=minGapChange || "";
    thresholdInput.removeAttribute("aria-invalid");
    $("minChangeError").textContent="";
  };
  const categoryChange=id=>{selectedCategory=id; listing.page=0;giResults()};
  $("categorySelect").onchange=e=>categoryChange(e.target.value);
  document.querySelector(".catMenu").onclick=e=>{const b=e.target.closest("[data-category]");if(b)categoryChange(b.dataset.category)};
  $("cardMode").onclick=()=>{displayStyle="cards";giResults()};
  $("listMode").onclick=()=>{displayStyle="list";giResults()};
  for (const [id,filter] of curveChoices) {
    $(id).onclick=()=>{
      if(filter==="complete" && curveFilter!=="complete") sortBy="gap1h";
      curveFilter=filter;
      if(listing.source==="chtc-product-gi") listing.source="all";
      $("giSource").value=listing.source;
      listing.page=0;
      giResults();
    };
  }
  $("evaluatedFoods").onclick=()=>{curveFilter="";listing.source="chtc-product-gi";listing.page=0;$("giSource").value=listing.source;giResults()};
  for (const [id, prop] of [["giSource","source"],["giRegion","region"],["pageSize","size"]]) {
    $(id).value=listing[prop];
    $(id).onchange=e=>{listing[prop]=prop==="size"?Number(e.target.value):e.target.value; listing.page=0; giResults()};
  }
  $("sort").value=sortBy;
  $("sort").onchange=e=>{sortBy=e.target.value; listing.page=0; giResults()};
  $("clearFilters").onclick=()=>{query=""; $("giQuery").value=""; listing.page=0; listing.source="all"; listing.region=""; selectedCategory="all"; selectedGiBand=""; sortBy="source"; curveFilter=""; giView()};
  $("foodGrid").onclick=e=>{const card=e.target.closest("[data-open-food]"); if(card) openFood(card.dataset.openFood)};
  for (const id of ["topPager","bottomPager"]) $(id).onclick=e=>{
    const control=e.target.closest("[data-page-step]");
    if (!control) return;
    listing.page+=Number(control.dataset.pageStep); giResults();
    $("groupHeading").scrollIntoView({behavior:"instant"});
    $("groupHeading").setAttribute("tabindex","-1");$("groupHeading").focus({preventScroll:true});
  };
  $("giQuery").value=query;
  importControls(); giResults();
  if(localState.message || localState.busy || missingRequest) $("workbookRail").open=true;
}
function giResults() {
  const {groups} = foodCatalogue();
  const complete=curveFilter==="complete";
  if(!complete) {
    gapTrendFilter="";
    if(gapMinutes[sortBy] || sortBy==="change") sortBy="source";
  }
  $("gapTrendFilters").hidden=!complete;
  const allowMinimum=supportsChangeMinimum(gapTrendFilter);
  if(!allowMinimum) minGapChange=0;
  $("gapThreshold").hidden=!allowMinimum;
  if(document.activeElement!==$("minChange")) $("minChange").value=minGapChange || "";
  for(const button of $("gapThreshold").querySelectorAll("[data-min-change]")) {
    button.setAttribute("aria-pressed",String(minGapChange===Number(button.dataset.minChange)));
  }
  const minute=complete?gapMinutes[sortBy]:null;
  $("giBandNote").hidden=!selectedGiBand;
  $("giBandNote").textContent=selectedGiBand==="mixed"
    ?t("同一食物或做法的 GI 记录分属两个或更多等级。","This food or preparation has reported GI values in two or more bands.")
    :selectedGiBand==="missing"?t("当前来源没有可用于分级的单一 GI 数值。部分食物仍有实测血糖曲线或分组结果。","The current sources provide no single numeric GI for classification. Some foods still have measured glucose curves or subgroup results.")
    :t("仅收录已有 GI 数值均在所选等级内的食物。","Includes foods whose reported GI values all fall within the selected band.");
  for(const button of $("giBandFilters").querySelectorAll("button")) {
    button.setAttribute("aria-pressed",String(button.dataset.giBand===selectedGiBand));
  }
  const showSort=complete || Boolean(selectedGiBand);
  const sortHost=$(showSort?"completeSort":"usualSort");
  if($("sortLabel").parentNode!==sortHost) sortHost.append($("sortLabel"));
  $("completeSort").hidden=!showSort;
  for(const option of $("sort").options) {
    option.hidden=!complete && (Boolean(gapMinutes[option.value]) || option.value==="change");
    option.disabled=option.hidden;
  }
  $("sort").value=sortBy;
  const tokens = normalized(query).split(" ").filter(Boolean);
  const restrictRows = listing.source!=="all" || Boolean(listing.region);
  const bothMinimum=gapTrendFilter==="both"?minGapChange:(minGapChange || 1);
  const trendCounts={"":0,both:0,widened:0,narrowed:0,unchanged:0};
  const bandCounts=Object.fromEntries(Object.keys(giFilterLabels).map(key=>[key,0]));
  const matches=[];
  for (const group of groups.values()) {
    if (selectedCategory!=="all" && group.category!==selectedCategory) continue;
    if (!matchesCurveFilter(group,curveFilter) || !tokens.every(k=>group.search.includes(k))) continue;
    const rows = restrictRows ? group.rows.filter(r=>
      (listing.source==="all"||listing.source===r.source||(r.source===intlId&&listing.source==="T"+r.table)) &&
      (!listing.region || [r.region,r.country].includes(listing.region))) : group.rows;
    if (restrictRows&&!rows.length) continue;
    const numbers=rows.map(r=>r.gi).filter(Number.isFinite);
    const firstBand=numbers.length?giBandKey(numbers[0]):"missing";
    const band=numbers.every(value=>giBandKey(value)===firstBand)?firstBand:"mixed";
    const matchesBand=!selectedGiBand || selectedGiBand===band;
    const gaps=complete?{60:signedRiseGap(group.pair,60),120:signedRiseGap(group.pair,120)}:null;
    if(gaps) {
      gaps.change=Number((Math.abs(gaps[120])-Math.abs(gaps[60])).toFixed(10));
      const trend=gaps.change>0?"widened":gaps.change<0?"narrowed":"unchanged";
      if(matchesBand) {
        trendCounts[""]++;
        if(trend!=="unchanged" && Math.abs(gaps.change)>=bothMinimum) trendCounts.both++;
      }
      if(trend!=="unchanged" && Math.abs(gaps.change)<minGapChange) continue;
      if(matchesBand) trendCounts[trend]++;
      if(gapTrendFilter==="both" ? trend==="unchanged" : gapTrendFilter && gapTrendFilter!==trend) continue;
    }
    bandCounts[""]++;
    bandCounts[band]++;
    if(!matchesBand) continue;
    const rank=sortBy==="change"?-Math.abs(gaps.change):minute?-Math.abs(gaps[minute]):sortBy==="asc"?Math.min(...numbers):sortBy==="desc"?-Math.max(...numbers):
      (group.pair?.[0].row.shortcut?-2:group.pair?0:group.series.length?2:4)+(group.photo?0:1);
    matches.push({group,rows,rank,gaps});
  }
  for(const label of $("giBandFilters").querySelectorAll("[data-band-count]")) {
    const count=numberText(bandCounts[label.dataset.bandCount]);
    label.textContent=t("（"+count+" 种）","("+count+")");
  }
  if(complete) {
    for(const button of $("gapTrendFilters").querySelectorAll("[data-gap-trend]")) {
      const key=button.dataset.gapTrend;
      const minimumLabel=key==="both" && bothMinimum>0?" ≥ "+bothMinimum+" mmol/L":"";
      button.textContent=t(...gapTrendLabels[key])+minimumLabel+" · "+trendCounts[key];
      button.setAttribute("aria-pressed",String(gapTrendFilter===key));
    }
  }
  matches.sort((a,b)=>a.rank-b.rank);
  const total=matches.length, pages=Math.max(1,Math.ceil(total/listing.size));
  listing.page=Math.max(0,Math.min(listing.page,pages-1));
  const start=listing.page*listing.size;
  const url=new URL(location.href);
  const active={band:selectedGiBand,minChange:gapTrendFilter==="both"?String(minGapChange):minGapChange || "",trend:gapTrendFilter,sort:showSort || sortBy!=="source"?sortBy:"",category:selectedCategory==="all"?"":selectedCategory,source:listing.source==="all"?"":listing.source,q:query,curves:curveFilter==="measured"?"1":curveFilter,layout:displayStyle==="list"?"list":""};
  for(const [name,value] of Object.entries(active)) {if(value)url.searchParams.set(name,value);else url.searchParams.delete(name)}
  if(url.href!==location.href)history.replaceState(null,"",url);
  $("groupHeading").textContent=selectedCategory==="all"?t("全部食物","All foods"):categoryName(selectedCategory);
  $("categorySelect").value=selectedCategory;
  document.querySelectorAll("[data-category]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.category===selectedCategory)));
  $("clearFilters").hidden=!(query||curveFilter||selectedGiBand||selectedCategory!=="all"||restrictRows||sortBy!=="source");
  $("cardMode").setAttribute("aria-pressed",String(displayStyle==="cards"));
  $("listMode").setAttribute("aria-pressed",String(displayStyle==="list"));
  $("foodGrid").classList.toggle("listStyle",displayStyle==="list");
  $("evaluatedFoods").textContent=t("机构评价产品","Evaluated products");
  $("evaluatedFoods").setAttribute("aria-pressed",String(listing.source==="chtc-product-gi"));
  document.querySelectorAll("[data-curve-filter]").forEach(button=>{
    const filter=button.dataset.curveFilter;
    button.setAttribute("aria-pressed",String(curveFilter===filter && (filter!=="" || listing.source!=="chtc-product-gi")));
  });
  $("giCount").textContent=total?t("显示 ","Showing ")+numberText(start+1)+"–"+numberText(Math.min(start+listing.size,total))+t("，共 "," of ")+numberText(total)+t(" 项"," foods & preparations"):t("没有匹配的食物。可清除筛选或换一个关键词。","No matching foods. Clear filters or try another term.");
  const pageFoods=matches.slice(start,start+listing.size);
  $("chartKey").textContent=t("血糖较餐前的变化（mmol/L）","Change from baseline (mmol/L)")+
    (complete?t(" · 两组升幅先求差，再四舍五入。"," · Gaps are calculated before rounding."):"");
  $("chartKey").hidden=!pageFoods.some(m=>m.group.series.length);
  $("foodGrid").innerHTML=pageFoods.map(m=>foodCard(m.group,m.rows,minute,m.gaps)).join("");
  const pager='<button data-page-step="-1" '+(listing.page===0?"disabled":"")+' aria-label="'+t("上一页","Previous page")+'">‹</button> '+(listing.page+1)+" / "+pages+' <button data-page-step="1" '+(listing.page+1>=pages?"disabled":"")+' aria-label="'+t("下一页","Next page")+'">›</button>';
  $("topPager").innerHTML=pager; $("bottomPager").innerHTML=pager;
}

function evidenceBlock(evidence) {
  if (!evidence) return "";
  return '<div class="sourceProof"><span>'+esc(english?evidence.typeEn:zhStudyText(evidence.typeZh))+'</span><a target="_blank" rel="noopener noreferrer" href="'+esc(evidence.url)+'">'+esc(english?evidence.locatorEn:zhStudyText(evidence.locatorZh))+'</a></div>';
}

function renderSeries({row,study}) {
  const times=study.minutes, unit=esc(study.unit);
  const label=study.measure==="absolute"?t("平均葡萄糖","Mean glucose"):t("平均葡萄糖变化","Mean glucose change");
  const stats=[0,60,120].map(m=>{
    const i=times.indexOf(m);
    return '<div><small>'+[study.measure==="absolute"?t("起始","Baseline"):t("起点变化量","Starting change"),t("餐后 1 小时","1 hour"),t("餐后 2 小时","2 hours")][m/60]+'</small><br><b>'+curveNumber(row.mean[i],study,times[i])+'</b> '+unit+'</div>';
  }).join("");
  const dispersion=row.sd||row.sem;
  const table=times.map((m,i)=>'<tr><td>'+m+'</td><td>'+curveNumber(row.mean[i],study,times[i])+'</td><td>'+(dispersion?.[i]!=null?dispersion[i].toFixed(2):"—")+'</td></tr>').join("");
  return '<p><b>'+esc(foodName(row))+'</b> · '+esc(titleOf(study))+'</p><p class="foodSource">'+esc(english?row.portionEn:zhStudyText(row.portionZh))+t(" · 人数 "," · n = ")+esc(row.n)+(Number.isFinite(row.gi)?' · GI '+esc(row.gi):'')+'</p>'+
    '<div class="seriesStats">'+stats+'</div><p class="axisLabel">'+label+' ('+unit+')</p>'+chart(row,study)+'<p class="foodSource">'+t("横轴 · 进餐后分钟数","Horizontal axis · minutes after eating")+'</p>'+simFoodLink(study,row)+evidenceBlock(evidenceForCurve(row,study))+
    '<details><summary>'+t("数值与研究方法","Values and study methods")+'</summary><table><thead><tr><th>'+t("分钟","Minutes")+'</th><th>'+label+' ('+unit+')</th><th>'+(row.sem?t("均值标准误","SEM"):t("标准差","SD"))+' ('+unit+')</th></tr></thead><tbody>'+table+'</tbody></table><p>'+esc(english?study.methodEn:zhStudyText(study.methodZh))+'</p></details>';
}

// Related experiments are offered separately from this preparation's evidence.
const relatedIngredients = /\b(?:rice|apple|pear|banana|carrot|mango|grape|watermelon|potato|plantain|guava|papaya|bean|peach|persimmon|tangerine|bread|noodle|macaroni|jackfruit|rambutan|longan)s?\b/gi;
function relatedCurves(group) {
  if (group.series.length) return "";
  const family = name => (name||"").match(relatedIngredients)?.map(word=>word.toLowerCase().replace(/s$/,"").replace(/^potatoe$/,"potato"))||[];
  const words = new Set(family(group.en));
  if (!words.size) return "";
  const related = [...foodCatalogue().groups.values()].filter(g=>g.series.length && family(g.en).some(word=>words.has(word))).slice(0,5);
  if (!related.length) return "";
  return '<div class="relatedFoods"><p>'+t("相关食材的其他试验（品种或做法不同）","Other tests of related ingredients (varieties or preparations differ)")+'</p>'+
    related.map(g=>'<button type="button" data-related="'+esc(g.key)+'">'+esc(foodName(g))+'</button>').join("")+'</div>';
}

function preparationComparison(group,sources) {
  const row=group.rows.find(r=>r.cultivar && r.method);
  if(!row) return "";
  const peers=sources.get(row.source).rows.filter(r=>r.cultivar===row.cultivar);
  const cells=peers.map(r=>'<th scope="col">'+esc(t(...r.method))+'</th>').join("");
  const values=peers.map(r=>'<td'+(r.en===row.en?' class="currentPrep"':'')+'>'+r.gi+' ± '+r.sem+'</td>').join("");
  return '<table class="prepComparison"><caption>'+t("同品种四种做法 · 平均 GI ± 标准误","Four preparations of this cultivar · mean GI ± standard error")+'</caption><thead><tr>'+cells+'</tr></thead><tbody><tr>'+values+'</tr></tbody></table>';
}

function openFood(key) {
  const group=foodCatalogue().groups.get(key);
  if (!group) return;
  const url=new URL(location.href);
  url.searchParams.set("food",key);
  history.replaceState(null,"",url);
  const dialog=$("foodDialog");
  const sourcesMap=new Map(giSources().map(s=>[s.id,s]));
  const gis=group.rows.map(r=>{
    const src=sourcesMap.get(r.source);
    return '<div class="foodDataRow"><div><b>GI '+esc(r.gi??(english?r.raw:zhStudyText(r.raw))??"—")+'</b>'+
      (Number.isFinite(r.gi)?'<meter class="giScale" aria-label="GI" min="'+Math.min(0,r.gi)+'" max="'+Math.max(100,r.gi)+'" value="'+r.gi+'"></meter>':'')+
      (Number.isFinite(r.gi)?'<small>'+giBand(r.gi)+'</small>':"")+'</div><div class="recordProof"><b>'+esc(src?titleOf(src):r.source)+'</b>'+evidenceBlock(evidenceForGI(r))+'<details><summary>'+t("试验及条目详情","Record details")+'</summary><div class="facts">'+rowDetails(r,src)+'</div></details></div></div>';
  }).join("");
  const select=group.series.length>1?'<label>'+t("选择研究人群 ","Study population ")+'<select id="seriesSelect">'+group.series.map(({study},i)=>'<option value="'+i+'">'+esc(titleOf(study))+'</option>').join("")+'</select></label>':"";
  const img=group.photo;
  const changesText=img?.changes?.includes("Cropped")?t("经裁切、缩小并转为 WebP","Cropped, resized and converted to WebP"):t("经缩小并转为 WebP","Resized and converted to WebP");
  const photo=img?'<figure class="drawerPhoto"><img src="'+esc(img.src)+'" alt="'+esc(english?img.foodEn:zhStudyText(img.foodZh))+'"><figcaption>'+
    (img.kind==="ingredient"?t("食材示意","Ingredient illustration"):t("食物示意","Food illustration"))+' · '+esc(english?img.foodEn:zhStudyText(img.foodZh))+' · '+link(esc(img.url),t("图片原页","Original photo"))+'</figcaption><details><summary>'+t("图片署名与许可","Photo credit and license")+'</summary><small>'+link(esc(img.url),esc(img.title))+' · '+esc(img.author)+' · '+link(esc(img.licenseUrl),esc(img.license))+(img.changes?' · '+esc(changesText):"")+'</small></details></figure>':"";
  const curveSection='<section class="drawerSection"><h3>'+t("餐后血糖曲线","Post-meal glucose curve")+'</h3>'+select+'<div id="seriesBody">'+(group.series.length?renderSeries(group.series[0]):'<p>'+t("本站尚未收录此做法的分时血糖读数。GI 衡量一段时间内的相对血糖反应，单个 GI 值无法推算餐后 1 小时或 2 小时的血糖。","Time-point readings for this preparation are unavailable here. GI summarizes a relative glucose response over time. A GI value alone cannot yield a 1- or 2-hour glucose level.")+'</p>'+relatedCurves(group))+'</div></section>';
  const giSection=(gis?'<section class="drawerSection"><h3>'+t("血糖生成指数（GI）","Glycemic index (GI)")+'</h3><p class="foodSource">'+t("葡萄糖参考值为 100。范围取各条记录的最低值和最高值；不同做法、人群和研究可能得到不同结果。","Glucose reference = 100. A range shows the lowest and highest reported values. Preparations, study groups and results may differ.")+'</p>'+giGuide()+preparationComparison(group,sourcesMap)+gis+'</section>':"");
  dialog.innerHTML='<div class="drawerTop"><div class="drawerHeading"><small>'+esc(categoryName(group.category))+'</small><h2 id="drawerTitle">'+esc(foodName(group))+'</h2></div><button id="closeFood" autofocus>'+t("关闭","Close")+'</button></div>'+
    (group.series.length?curveSection+giSection:giSection+curveSection)+photo;
  if(select) $("seriesSelect").onchange=e=>$("seriesBody").innerHTML=renderSeries(group.series[Number(e.target.value)]);
  $("closeFood").onclick=()=>dialog.close();
  dialog.onclick=e=>{const related=e.target.closest("[data-related]");if(related){openFood(related.dataset.related);$("closeFood").focus();return}if(e.target===dialog){const rect=dialog.getBoundingClientRect();if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)dialog.close()}};
  dialog.onclose=()=>{const url=new URL(location.href);url.searchParams.delete("food");history.replaceState(null,"",url)};
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop=0;
}

/* ============================================================
   pages_main.js —— 主要业务页面
   ------------------------------------------------------------
   内容：
   1. pageDashboard()     仪表盘（出库统计兼容旧数据）
   2. pageMaterials()     物料库列表（搜索/筛选/分页）
   3. 物料新增/编辑表单弹窗（含实物照片上传、自定义分类）
   4. pageMaterialDetail() 物料详情 + 实物照片 + 全链路时间线
   5. pageStockIO()       出入库登记页（只有 入库/出库/库存调整 三种）
   6. pageAlerts()        库存预警页
   7. applyStockRecord()  出入库核心逻辑（所有页面共用）
   8. openStockIOModal()  快捷出入库弹窗（列表/详情页按钮）
   注：RECORD_TYPES / isOutType / isInType / compressImage 统一在 core.js 定义
   ============================================================ */

/* 说明：出入库类型 RECORD_TYPES / isOutType() / isInType() 已统一放在 core.js，
   全系统只有三种操作：入库（+）、出库（−）、库存调整（盘点纠错）。
   原来的"领用出库/消耗出库/借出/归还"全部简化，旧数据启动时自动迁移（见 core.js migrateLegacyData） */

/* ==================== 2. 仪表盘 ==================== */

async function pageDashboard() {
  var records = await State.loadRecords();                     // 全部出入库记录
  var mats = State.materials;                                  // 全部物料
  var admin = isAdminNow();                                    // 管理员视角才显示涉钱内容（普通成员隐藏）
  /* ---- 计算统计指标 ---- */
  var totalValue = 0;                                          // 库存总价值
  for (var i = 0; i < mats.length; i++) { totalValue += (mats[i].price || 0) * (mats[i].stock || 0); }  // Σ 单价×库存
  var alerts = State.alertList();                              // 预警物料
  var monthNow = monthKey();                                   // 当前月份 "2026-09"
  var monthOutCount = 0;                                       // 本月出库笔数
  for (var r = 0; r < records.length; r++) {                   // 遍历记录
    if (records[r].revoked || records[r].deleted) continue;      // 已撤回 / 已删除的记录不算
    if (monthKey(records[r].time) === monthNow && isOutType(records[r].type)) monthOutCount++;  // 出库（新旧类型都算）
  }
  /* ---- 消耗排行（近 90 天出库数量 Top8） ---- */
  var day90 = Date.now() - 90 * 86400000;                      // 90 天前的时间戳
  var useMap = {};                                             // key -> 出库量聚合（带 id/名称）
  for (var u = 0; u < records.length; u++) {                   // 遍历记录
    var rec = records[u];                                      // 当前记录
    if (rec.revoked || rec.deleted) continue;                  // 已撤回 / 已删除的记录不算
    if (rec.time >= day90 && isOutType(rec.type)) {             // 近 90 天出库（新旧类型都算）
      var key = rec.materialId || rec.materialName;            // 聚合键（优先 id）
      if (!useMap[key]) useMap[key] = { qty: 0, mid: rec.materialId || '', name: rec.materialName };  // 初始化
      useMap[key].qty += rec.qty;                               // 累加数量
    }
  }
  var rankArr = [];                                            // 转数组
  for (var k in useMap) rankArr.push({ label: useMap[k].name, value: useMap[k].qty, id: useMap[k].mid });  // 装入（id：条形可点弹详情）
  rankArr.sort(function (a, b) { return b.value - a.value; });  // 降序
  var rankTop = rankArr.slice(0, 8).map(function (x) { x.text = x.value + ' 个/件'; return x; });  // 取前 8
  /* ---- 近 6 个月采购支出 / 领用成本趋势 ---- */
  var labels = [], buyVals = [], useVals = [];                 // 三个数组：月份、采购、领用
  for (var m = 5; m >= 0; m--) {                               // 从 5 个月前到本月
    var d = new Date();                                        // 当前
    d.setMonth(d.getMonth() - m);                              // 往前推 m 个月
    var mk = monthKey(d.getTime());                            // 月份键
    labels.push(mk.slice(2));                                  // 标签 "26-09"
    buyVals.push(0); useVals.push(0);                           // 初始 0
    for (var b = 0; b < records.length; b++) {                 // 遍历记录累计
      if (records[b].revoked || records[b].deleted) continue;  // 已撤回 / 已删除的记录不算
      if (monthKey(records[b].time) !== mk) continue;          // 不在本月跳过
      if (isInType(records[b].type)) buyVals[buyVals.length - 1] += (records[b].qty * (records[b].price || 0));  // 入库金额（旧"归还"也算）
      if (isOutType(records[b].type)) useVals[useVals.length - 1] += (records[b].qty * (records[b].price || 0));  // 出库成本（新旧类型都算）
    }
  }
  var buyValsInt = buyVals.map(function (v) { return Math.round(v); });  // 取整显示
  var useValsInt = useVals.map(function (v) { return Math.round(v); });
  /* ---- 最近动态（最新 8 条，已撤回的旧账不再展示） ---- */
  var activeRecs = [];                                            // 有效记录集合
  for (var ar = 0; ar < records.length; ar++) {                   // 过滤掉已撤回 / 已删除的
    if (!records[ar].revoked && !records[ar].deleted) activeRecs.push(records[ar]);
  }
  var sorted = activeRecs.sort(function (a, b) { return b.time - a.time; });  // 按时间倒序
  var recent = sorted.slice(0, 8);                             // 取前 8
  var recentHtml = '';                                         // 动态 HTML
  for (var q = 0; q < recent.length; q++) {                    // 逐条渲染
    var rc = recent[q];                                        // 当前记录
    var tp = recTypeView(rc);                                  // 类型信息（新增物料的锚点显示为"新增物料"）
    recentHtml += '<div class="act-item">' +
      '<span class="badge ' + tp.badge + '" style="flex:none">' + tp.label + '</span>' +
      '<span class="t-link" style="flex:1" onclick="gotoMaterial(\'' + rc.materialId + '\')">' + escapeHtml(rc.materialName) + ' <b>×' + rc.qty + '</b></span>' +
      '<span style="flex:none;font-size:12px;color:var(--text-sub)">' + escapeHtml(rc.operator) + ' · ' + fmtDateShort(rc.time) + '</span>' +
      '</div>';
  }
  if (recent.length === 0) recentHtml = '<div class="empty">还没有出入库记录，到"物料库"点行尾的 入 / 出 按钮记一笔吧</div>';  // 空状态（出入库已改为弹窗，无独立页面）
  /* ---- 预警前 5 ---- */
  var alertHtml = '';                                          // 预警列表 HTML
  var alertTop = alerts.slice(0, 5);                           // 前 5 条
  for (var a = 0; a < alertTop.length; a++) {                   // 逐条渲染
    var al = alertTop[a];                                      // 当前预警
    alertHtml += '<div class="act-item">' +
      '<span class="badge ' + (al.level === 'danger' ? 'badge-red' : 'badge-yellow') + '">' + (al.level === 'danger' ? '告急' : '偏低') + '</span>' +
      '<span class="t-link" style="flex:1" onclick="gotoMaterial(\'' + al.m.id + '\')">' + escapeHtml(al.m.name) + '</span>' +
      '<span style="flex:none;font-size:12px;color:var(--text-sub)">剩 ' + al.m.stock + ' / 警戒 ' + al.m.minStock + '</span>' +
      '</div>';
  }
  if (alertTop.length === 0) alertHtml = '<div class="empty">库存都很充足，棒棒的</div>';  // 空状态

  /* ---- 输出页面 ---- */
  $('#page').innerHTML = '' +
    /* 页头大标题（顶栏不再重复显示页面名） */
    '<div class="page-head"><div><div class="page-title">仪表盘</div><div class="page-desc">库存与经费一览</div></div></div>' +
    /* 统计卡片 */
    '<div class="stat-grid">' +
      '<div class="stat-card"><div class="stat-ico" style="background:var(--primary-light);color:var(--primary)">' + ICONS.box + '</div><div><div class="s-val">' + mats.length + '</div><div class="s-label">物料种类</div></div></div>' +
      /* "库存总价值"涉及钱：只给管理员看，普通成员不渲染这张卡片 */
      (admin ? '<div class="stat-card"><div class="stat-ico" style="background:rgba(22,163,74,.12);color:var(--success)">' + ICONS.chart + '</div><div><div class="s-val">' + fmtMoney(totalValue) + '</div><div class="s-label">库存总价值</div></div></div>' : '') +
      '<div class="stat-card"><div class="stat-ico" style="background:rgba(220,38,38,.1);color:var(--danger)">' + ICONS.alert + '</div><div><div class="s-val" style="color:' + (alerts.length ? 'var(--danger)' : 'inherit') + '">' + alerts.length + '</div><div class="s-label">预警物料</div></div></div>' +
      '<div class="stat-card"><div class="stat-ico" style="background:rgba(2,132,199,.1);color:var(--info)">' + ICONS.swap + '</div><div><div class="s-val">' + monthOutCount + '</div><div class="s-label">本月出库笔数</div></div></div>' +
    '</div>' +
    /* 两个趋势图放同一行、一样大小（涉钱：仅管理员渲染这一行） */
    (admin ? '<div class="grid-2">' +
      '<div class="card"><div class="card-title">入库支出趋势（近 6 个月 / 元）</div>' + lineChart(labels, buyValsInt, null, '#16a34a') + '</div>' +
      '<div class="card"><div class="card-title">出库成本趋势（近 6 个月 / 元）</div>' + lineChart(labels, useValsInt, null, '#0284c7') + '</div>' +
    '</div>' : '') +
    /* 排行 + 预警同一行（成员版右侧不再留空白） */
    '<div class="grid-2">' +
      '<div class="card"><div class="card-title">消耗排行（近 90 天）<span class="more"><a onclick="gotoPage(\'stats\')" style="cursor:pointer">查看全部 →</a></span></div>' + barChart(rankTop) + '</div>' +
      '<div class="card"><div class="card-title">库存预警<span class="more"><a onclick="gotoPage(\'alerts\')" style="cursor:pointer">全部预警 →</a></span></div><div class="dash-activity">' + alertHtml + '</div></div>' +
    '</div>' +
    /* 最近动态独占一行（通栏展示更完整） */
    '<div class="card"><div class="card-title">最近动态<span class="more"><a onclick="gotoPage(\'history\')" style="cursor:pointer">历史追溯 →</a></span></div><div class="dash-activity">' + recentHtml + '</div></div>';
}

/* ==================== 3. 物料库列表 ==================== */

/* 列表筛选状态（全局，切页保持） */
var MatState = { q: '', pkg: '', loc: '', cat: '', sub: '', tag: '', sort: 'locNo', sortDir: 'asc', page: 1, pageSize: 15, showAllTags: false };

async function pageMaterials() {
  /* 记录刷新前搜索框是否有焦点、光标在哪：整页重绘会把输入框换成新的，需要把焦点和光标还回去 */
  var searchHadFocus = !!(document.activeElement && document.activeElement.id === 'mat-q');
  var searchCaret = searchHadFocus ? document.activeElement.selectionStart : -1;
  /* 封装下拉选项（从物料聚合） */
  var pkgSet = {};                                                // 封装去重集合
  for (var pk = 0; pk < State.materials.length; pk++) {          // 遍历物料
    if (State.materials[pk].pkg) pkgSet[State.materials[pk].pkg] = 1;  // 收集
  }
  var pkgOpts = '<option value="">全部封装</option>';            // 默认项
  for (var pk2 in pkgSet) pkgOpts += '<option value="' + escapeHtml(pk2) + '"' + (MatState.pkg === pk2 ? ' selected' : '') + '>' + escapeHtml(pk2) + '</option>';
  /* 存放位置下拉固定四项：全部位置 / 货柜 / 货架 / 其他（其他=自定义位置） */
  var locOpts = '<option value="">全部位置</option>' +
    '<option value="货柜"' + (MatState.loc === '货柜' ? ' selected' : '') + '>货柜</option>' +
    '<option value="货架"' + (MatState.loc === '货架' ? ' selected' : '') + '>货架</option>' +
    '<option value="其他"' + (MatState.loc === '其他' ? ' selected' : '') + '>其他</option>';
  /* 母分类下拉选项 */
  var catOpts = '<option value="">全部母类</option>';            // 默认项
  for (var c = 0; c < CAT_TREE.length; c++) {                     // 遍历分类树
    catOpts += '<option value="' + escapeHtml(CAT_TREE[c].name) + '"' + (MatState.cat === CAT_TREE[c].name ? ' selected' : '') + '>' + escapeHtml(CAT_TREE[c].name) + '</option>';
  }
  /* 子分类下拉选项（跟随母分类） */
  var subOpts = '<option value="">全部子类</option>';            // 默认项
  if (MatState.cat) {                                             // 已选母分类
    for (var s2 = 0; s2 < CAT_TREE.length; s2++) {                // 找到该母分类
      if (CAT_TREE[s2].name === MatState.cat) {                   // 匹配
        var subs = CAT_TREE[s2].subs;                             // 子分类数组
        for (var sb = 0; sb < subs.length; sb++) {                // 生成选项
          subOpts += '<option value="' + escapeHtml(subs[sb]) + '"' + (MatState.sub === subs[sb] ? ' selected' : '') + '>' + escapeHtml(subs[sb]) + '</option>';
        }
        break;                                                    // 找到就停
      }
    }
  }

  /* 面包屑：只有选了分类才显示（否则和页头标题重复） */
  var crumb = (MatState.cat || MatState.sub)
    ? '<div class="breadcrumb"><a onclick="gotoPage(\'materials\')">物料库</a>' +
      (MatState.cat ? ' › <a onclick="filterByCat(\'' + escapeHtml(MatState.cat) + '\')">' + escapeHtml(MatState.cat) + '</a>' : '') +
      (MatState.sub ? ' › <span class="cur">' + escapeHtml(MatState.sub) + '</span>' : '') +
      '</div>'
    : '';

  /* 输出页面骨架：页头 + 工具栏（搜索框在这里） + 结果容器。
     关键设计：搜索输入时只刷新 #mat-results（表格/分页/标签栏），
     工具栏的 DOM 永远不替换，拼音输入法就不会被打断。 */
  $('#page').innerHTML =
    '<div class="page-head">' +
      '<div><div class="page-title">物料库</div><div class="page-desc">支持中文 / 拼音 / 型号 / 丝印 / 别称 / 用途描述模糊搜索</div></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
        '<button class="btn btn-outline" onclick="openPhotoRecog()">' + ICONS.image + '图片识别</button>' +  // 图片识别：AI 看图自动填登记表
        (Auth.can('manage') ? '<button class="btn btn-outline" onclick="exportMaterialsCSV()">' + ICONS.database + '导出 Excel</button>' : '') +
        (Auth.can('manage') ? '<button class="btn btn-primary" onclick="openMaterialForm(\'\')">' + ICONS.plus + '新增物料</button>' : '') +
      '</div>' +
    '</div>' +
    crumb +
    '<div class="card">' +
      /* 搜索与筛选工具栏（搜索时绝不重绘这一块） */
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;align-items:center">' +
        '<div style="flex:1 1 180px;min-width:150px;position:relative">' +
          '<input class="input" id="mat-q" placeholder="搜索名称 / 型号 / 丝印 / 封装 / 位置…" value="' + escapeHtml(MatState.q) + '" oninput="onMatSearch(this.value)" oncompositionstart="mfSearchCompStart()" oncompositionend="mfSearchCompEnd(this.value)" />' +
        '</div>' +
        '<select class="select" style="width:105px" id="mat-pkg" onchange="filterByPkg(this.value)">' + pkgOpts + '</select>' +
        '<select class="select" style="width:110px" id="mat-loc" onchange="filterByLoc(this.value)">' + locOpts + '</select>' +
        '<select class="select" style="width:120px" id="mat-cat" onchange="filterByCat(this.value)">' + catOpts + '</select>' +
        '<select class="select" style="width:112px" id="mat-sub" onchange="filterBySub(this.value)">' + subOpts + '</select>' +
        '<select class="select" style="width:130px" onchange="MatState.sort=this.value;MatState.page=1;pageMaterials()">' +
          '<option value="locNo"' + (MatState.sort === 'locNo' ? ' selected' : '') + '>按位置编号排序</option>' +
          '<option value="stock"' + (MatState.sort === 'stock' ? ' selected' : '') + '>按库存排序</option>' +
          '<option value="price"' + (MatState.sort === 'price' ? ' selected' : '') + '>按单价排序</option>' +
          '<option value="time"' + (MatState.sort === 'time' ? ' selected' : '') + '>按照更新时间排序</option>' +
        '</select>' +
        '<button class="btn btn-primary" style="padding:0 16px;height:38px;font-size:13.5px;font-weight:600;white-space:nowrap" onclick="toggleSortDir()" title="切换正序 / 倒序">' + (MatState.sortDir === 'desc' ? '降序 ↓' : '升序 ↑') + '</button>' +
      '</div>' +
      (!isAdminNow() ? '<div class="form-hint" style="margin-bottom:10px">🔒 普通成员只能查看自己<b>做过有效出入库</b>（数量不能为 0）的物料位置，解锁后 <b>10 分钟</b>内有效。</div>' : '') +
      /* 结果区：标签栏 + 表格 + 分页（搜索/翻页/点标签时单独刷新这里） */
      '<div id="mat-results"></div>' +
    '</div>';

  renderMatResults();                                             // 填充结果区

  /* 恢复搜索框焦点与光标：只要刷新前正在输入，就还给新输入框（清空内容后也要保持选中） */
  var qInput = $('#mat-q');                                       // 搜索框
  if (qInput && searchHadFocus) {                                 // 刷新前光标在搜索框里
    qInput.focus();                                               // 重新聚焦
    var caretPos = searchCaret >= 0 ? Math.min(searchCaret, qInput.value.length) : qInput.value.length;  // 尽量回到原来的光标位置
    qInput.setSelectionRange(caretPos, caretPos);                 // 恢复光标，避免跳到最前面
  }
}

/* 刷新物料库的结果区（标签栏 + 表格 + 分页）：搜索时只替换这一块，
   不动工具栏里的搜索框，保证拼音输入法拼写过程中输入框元素始终是同一个 */
function renderMatResults() {
  var box = $('#mat-results');                                    // 结果区容器
  if (!box) { pageMaterials(); return; }                           // 不在物料库页：走整页渲染兜底
  /* 按筛选条件搜索 */
  var list = Search.query(MatState.q);                          // 先按关键词模糊搜索
  if (MatState.pkg) {                                           // 选择了封装
    list = list.filter(function (m) { return (m.pkg || '') === MatState.pkg; });  // 过滤
  }
  if (MatState.loc) {                                           // 选择了存放位置
    if (MatState.loc === '其他') list = list.filter(function (m) { var _lv = m.loc || ''; return _lv.indexOf('货架') !== 0 && _lv.indexOf('货柜') !== 0; });  // 其他=不以货架/货柜开头的自定义
    else list = list.filter(function (m) { return (m.loc || '').indexOf(MatState.loc) === 0; });  // 货架/货柜前缀匹配（如"货架A"）
  }
  if (MatState.cat) {                                            // 选择了母分类
    list = list.filter(function (m) { return m.cat === MatState.cat; });  // 过滤
  }
  if (MatState.sub) {                                           // 选择了子分类
    list = list.filter(function (m) { return m.sub === MatState.sub; });    // 过滤
  }
  if (MatState.tag) {                                           // 选择了标签
    list = list.filter(function (m) { return (m.tags || []).indexOf(MatState.tag) >= 0; });  // 过滤
  }
  /* 排序 */
  var s = MatState.sort;                                        // 排序方式
  list = list.slice().sort(function (a, b) {                    // 不改变原数组
    if (s === 'name') return (a.name || '').localeCompare(b.name || '');           // 按名称
    if (s === 'time') return MatState.sortDir === 'desc'                           // 更新时间：按方向按钮
      ? (b.updatedAt || 0) - (a.updatedAt || 0)
      : (a.updatedAt || 0) - (b.updatedAt || 0);
    if (s === 'stock') return MatState.sortDir === 'desc'                          // 库存：按方向按钮
      ? (b.stock || 0) - (a.stock || 0)
      : (a.stock || 0) - (b.stock || 0);
    if (s === 'price') return MatState.sortDir === 'desc'                          // 单价：按方向按钮
      ? (b.price || 0) - (a.price || 0)
      : (a.price || 0) - (b.price || 0);
    return MatState.sortDir === 'desc'                                             // 位置编号：按当前方向
      ? (b.locNo || '').localeCompare(a.locNo || '')
      : (a.locNo || '').localeCompare(b.locNo || '');
  });
  /* 分页 */
  var total = list.length;                                       // 总条数
  var totalPages = Math.max(Math.ceil(total / MatState.pageSize), 1);  // 总页数
  if (MatState.page > totalPages) MatState.page = totalPages;     // 越界纠正
  var start = (MatState.page - 1) * MatState.pageSize;           // 起始下标
  var pageItems = list.slice(start, start + MatState.pageSize);  // 本页数据

  /* 生成行 HTML */
  var rows = '';                                                  // 行集合
  for (var i = 0; i < pageItems.length; i++) {                    // 遍历本页
    var m = pageItems[i];                                         // 当前物料
    var stockBadge = '';                                          // 库存徽章
    if (m.minStock && m.stock <= m.minStock) stockBadge = '<span class="badge badge-red">' + m.stock + ' ' + escapeHtml(m.unit || '') + '</span>';  // 告急
    else if (m.minStock && m.stock <= m.minStock * 1.5) stockBadge = '<span class="badge badge-yellow">' + m.stock + ' ' + escapeHtml(m.unit || '') + '</span>';  // 偏低
    else stockBadge = '<span class="num">' + m.stock + ' ' + escapeHtml(m.unit || '') + '</span>';  // 正常
    var tagsHtml = '';                                            // 标签串
    var tags = m.tags || [];                                      // 标签数组
    for (var t = 0; t < tags.length && t < 3; t++) {              // 最多显示 3 个
      tagsHtml += '<span class="tag-chip" onclick="filterByTag(\'' + escapeHtml(tags[t]) + '\')">' + escapeHtml(tags[t]) + '</span> ';  // 点标签筛选
    }
    rows += '<tr>' +
      '<td style="white-space:nowrap">' + locBadge(m.loc, m.locNo, !canSeeLoc(m.id)) + '</td>' +   // 位置+编号一个框拼一起（#FF7F27）
      '<td><span class="t-link" onclick="gotoMaterial(\'' + m.id + '\')">' + escapeHtml(m.name) + '</span><div style="font-size:12px;color:var(--text-sub)">' + escapeHtml(m.model || '') + '</div></td>' +
      '<td style="white-space:nowrap">' + escapeHtml(m.pkg || '-') + '</td>' +
      '<td style="white-space:nowrap">' + escapeHtml(m.cat || '') + '<div style="font-size:12px;color:var(--text-sub)">' + escapeHtml(m.sub || '') + '</div></td>' +
      '<td>' + tagsHtml + '</td>' +
      '<td>' + stockBadge + '</td>' +
      '<td class="num">' + fmtMoney(m.price) + '</td>' +
      '<td style="white-space:nowrap">' +
        '<button class="btn btn-sm btn-success" onclick="openStockIOModal(\'' + m.id + '\',\'in\')" title="入库">入</button> ' +
        '<button class="btn btn-sm btn-blue" onclick="openStockIOModal(\'' + m.id + '\',\'out\')" title="出库">出</button> ' +
        (Auth.can('manage') ? '<button class="btn btn-sm btn-outline" onclick="openMaterialForm(\'' + m.id + '\')" title="编辑">' + ICONS.edit + '</button> ' : '') +
      '</td>' +
      '</tr>';
  }
  if (pageItems.length === 0) {                                  // 没数据
    rows = '<tr><td colspan="8"><div class="empty"><div class="e-ico">' + ICONS.box + '</div>没有找到物料<br><span style="font-size:12px">试试换个关键词，或点击"新增物料"</span></div></td></tr>';
  }

  /* 全部标签聚合（供标签筛选） */
  var tagSet = {};                                                // 标签去重集合
  for (var tg = 0; tg < State.materials.length; tg++) {           // 遍历物料
    var tt = State.materials[tg].tags || [];                       // 物料标签
    for (var t2 = 0; t2 < tt.length; t2++) tagSet[tt[t2]] = (tagSet[tt[t2]] || 0) + 1;  // 计数
  }
  /* 标签按使用次数排序，默认只露 12 个高频的，其余收进"更多"，避免标签墙把表格挤出屏幕 */
  var tagEntries = [];                                            // [标签, 次数] 数组
  for (var key in tagSet) tagEntries.push([key, tagSet[key]]);    // 转数组
  tagEntries.sort(function (a, b) { return b[1] - a[1]; });       // 用得多的在前
  var TAG_LIMIT = 12;                                             // 默认显示个数
  var showAll = !!MatState.showAllTags;                           // 是否已展开
  var visible = (showAll || tagEntries.length <= TAG_LIMIT) ? tagEntries : tagEntries.slice(0, TAG_LIMIT);  // 本次显示
  var tagChips = '';                                              // 标签栏 HTML
  for (var te = 0; te < visible.length; te++) {                   // 遍历可见标签
    var tk = visible[te][0];                                      // 标签名
    var on = MatState.tag === tk ? ' style="outline:2px solid var(--primary)"' : '';  // 选中态
    tagChips += '<span class="tag-chip" ' + on + 'onclick="filterByTag(\'' + escapeHtml(tk) + '\')">' + escapeHtml(tk) + '</span> ';  // 可点筛选
  }
  if (MatState.tag && !visible.some(function (v) { return v[0] === MatState.tag; })) {   // 选中的标签被折叠了
    tagChips += '<span class="tag-chip" style="outline:2px solid var(--primary)" onclick="filterByTag(\'' + escapeHtml(MatState.tag) + '\')">' + escapeHtml(MatState.tag) + '</span> ';  // 补显出来
  }
  if (tagEntries.length > TAG_LIMIT) {                            // 还有被折叠的标签
    tagChips += '<span class="tag-chip" style="opacity:.75" onclick="MatState.showAllTags=!MatState.showAllTags;renderMatResults()">' + (showAll ? '收起 ↑' : '更多 ' + (tagEntries.length - TAG_LIMIT) + ' ↓') + '</span> ';  // 展开/收起
  }

  /* 页码按钮：常见网页样式，1 … 4 5 6 … 10（当前页高亮） */
  var pagerNums = '';
  var pageList = matPagerNumbers(MatState.page, totalPages);          // 需要展示的页码（含省略号）
  for (var pi = 0; pi < pageList.length; pi++) {
    var pv = pageList[pi];                                            // 当前项：页码数字或 '...'
    if (pv === '...') {                                               // 省略号不生成按钮
      pagerNums += '<span class="p-dots">…</span>';
    } else {
      pagerNums += '<button class="btn btn-sm p-num' + (pv === MatState.page ? ' active' : '') + '" onclick="matGoPage(' + pv + ')">' + pv + '</button>';
    }
  }

  /* 输出结果区 */
  box.innerHTML =
    /* 标签栏 + 清除按钮同一行：左标签、右清除；没有任何筛选时整行不渲染，界面更干净 */
    (function () {
      var hasFilter = !!(MatState.q || MatState.pkg || MatState.loc || MatState.cat || MatState.sub || MatState.tag);  // 是否有生效的筛选
      if (!tagChips && !hasFilter) return '';                                       // 无标签也无筛选：不占空间
      return '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:12px">' +
        (tagChips ? '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap"><span style="font-size:12px;color:var(--text-sub)">按标签筛选：</span>' + tagChips + '</div>' : '<span></span>') +
        (hasFilter ? '<button class="btn-clear" onclick="matClearAll()">' + ICONS.close + '清除筛选</button>' : '') +
      '</div>';
    })() +
    /* 表格 */
    '<div class="table-wrap"><table class="tbl">' +
      '<thead><tr><th>位置</th><th>名称 / 型号</th><th>封装</th><th>类别</th><th>标签</th><th>库存</th><th>单价</th><th>操作</th></tr></thead>' +
      '<tbody>' + rows + '</tbody>' +
    '</table></div>' +
    /* 分页 */
    '<div class="pager">' +
      '<span class="p-info">共 ' + total + ' 种物料 · 第 ' + MatState.page + ' / ' + totalPages + ' 页</span>' +
      '<div class="p-btns">' +
        '<button class="btn btn-sm" ' + (MatState.page <= 1 ? 'disabled' : '') + ' onclick="matGoPage(' + (MatState.page - 1) + ')">上一页</button>' +
        pagerNums +
        '<button class="btn btn-sm" ' + (MatState.page >= totalPages ? 'disabled' : '') + ' onclick="matGoPage(' + (MatState.page + 1) + ')">下一页</button>' +
        /* 页码跳转：输入页码后回车或点"跳转" */
        '<span style="font-size:12.5px;color:var(--text-sub);margin-left:6px">跳至</span>' +
        '<input class="input" id="mat-page-jump" type="number" min="1" max="' + totalPages + '" value="' + MatState.page + '" style="width:64px;height:30px;text-align:center;padding:0 4px" onkeydown="if(event.keyCode===13){event.preventDefault();matJumpPage();}" />' +
        '<span style="font-size:12.5px;color:var(--text-sub)">页</span>' +
        '<button class="btn btn-sm" onclick="matJumpPage()">跳转</button>' +
      '</div>' +
    '</div>';
}

/* 计算要展示的页码：总页数少时全列出，多时用省略号收窄（如 1 … 4 5 6 … 20） */
function matPagerNumbers(cur, total) {
  var arr = [];                                                    // 页码数组（'...' 表示省略号）
  if (total <= 7) {                                                // 7 页以内：全部列出
    for (var i = 1; i <= total; i++) arr.push(i);
    return arr;
  }
  arr.push(1);                                                     // 始终显示第一页
  var startNo = Math.max(2, cur - 1);                              // 当前页前一页
  var endNo = Math.min(total - 1, cur + 1);                        // 当前页后一页
  if (startNo > 2) arr.push('...');                                // 第一页和当前区间之间省略
  for (var j = startNo; j <= endNo; j++) arr.push(j);              // 当前页及相邻页
  if (endNo < total - 1) arr.push('...');                          // 当前区间和最后一页之间省略
  arr.push(total);                                                 // 始终显示最后一页
  return arr;
}

/* 跳到指定页码：越界自动纠正后刷新列表 */
function matGoPage(p) {
  var v = parseInt(p, 10);                                         // 目标页码
  if (!v || v < 1) v = 1;                                          // 非数字或小于 1：回第一页
  MatState.page = v;                                               // 写入当前页（渲染时会自动纠正越界）
  renderMatResults();                                              // 只刷新结果区（不动搜索框）
}

/* 输入框跳页：读取页码，限制在 1~总页数 之间后刷新列表 */
function matJumpPage() {
  var el = $('#mat-page-jump');                                    // 页码输入框
  if (!el) return;                                                 // 不在列表页就不处理
  var maxPage = parseInt(el.getAttribute('max'), 10) || 1;         // 总页数（渲染时写在 max 上）
  var v = parseInt(el.value, 10);                                  // 用户输入的页码
  if (!v || v < 1) v = 1;                                          // 非数字或小于 1：回第一页
  if (v > maxPage) v = maxPage;                                    // 超过总页数：取最后一页
  matGoPage(v);                                                    // 交给统跳页函数处理
}

/* 清除所有排序筛选：搜索词 + 全部筛选 + 排序恢复默认 */
function matClearAll() {
  MatState.q = ''; MatState.pkg = ''; MatState.loc = ''; MatState.cat = ''; MatState.sub = ''; MatState.tag = '';
  MatState.sort = 'locNo'; MatState.sortDir = 'asc'; MatState.page = 1;
  pageMaterials();
}

/* 搜索框输入（防抖后刷新列表） */
var MF_SEARCH_COMPOSING = false;                                    // 正在用拼音输入法打字（拼写未上屏）

var onMatSearch = debounce(function (val) {
  if (MF_SEARCH_COMPOSING) return;                                  // 拼音还没上屏：先不刷新，避免重绘打断输入法
  MatState.q = val;                                                 // 保存关键词
  MatState.page = 1;                                                // 回到第一页
  renderMatResults();                                               // 只刷新结果区（工具栏/搜索框不动，拼音不会被打断）
}, 250);

/* 拼音输入开始：暂停列表刷新 */
function mfSearchCompStart() {
  MF_SEARCH_COMPOSING = true;                                       // 标记输入法正在拼写
}

/* 拼音输入结束（选词上屏）：补一次搜索 */
function mfSearchCompEnd(val) {
  MF_SEARCH_COMPOSING = false;                                      // 拼写结束
  onMatSearch(val || '');                                           // 按上屏后的内容刷新
}

/* 按母分类筛选 */
function filterByCat(cat) {
  MatState.cat = cat;                                              // 保存选择
  MatState.sub = '';                                               // 子分类重置
  MatState.page = 1;                                               // 回第一页
  pageMaterials();                                                 // 刷新
}

/* 按子分类筛选 */
function filterBySub(sub) {
  MatState.sub = sub;                                              // 保存
  MatState.page = 1;
  pageMaterials();
}

/* 按标签筛选（再次点击取消） */
function filterByTag(tag) {
  MatState.tag = (MatState.tag === tag) ? '' : tag;                // 相同标签再点一次 = 取消
  MatState.page = 1;
  renderMatResults();                                              // 标签栏在结果区里，只刷新结果区
}

/* 按封装筛选 */
function filterByPkg(v) {
  MatState.pkg = v;                                                 // 保存选择
  MatState.page = 1;                                                // 回第一页
  pageMaterials();                                                  // 刷新
}

/* 按存放位置筛选 */
function filterByLoc(v) {
  MatState.loc = v;                                                 // 保存选择
  MatState.page = 1;                                                // 回第一页
  pageMaterials();                                                  // 刷新
}

/* 切换排序方向（升序 / 降序） */
function toggleSortDir() {
  MatState.sortDir = (MatState.sortDir === 'desc') ? 'asc' : 'desc';  // 切换方向
  MatState.page = 1;                                                  // 回第一页
  pageMaterials();                                                    // 刷新
}

/* ==================== 4. 物料新增 / 编辑表单 ==================== */

/* 打开物料表单弹窗：传空串=新增，传 id=编辑 */
function openMaterialForm(id) {
  if (!Auth.can('manage')) { toast('您没有管理物料的权限，请联系管理员', 'warn'); return; }  // 权限检查
  var m = null;                                                    // 编辑目标
  if (id) {                                                        // 传了 id：找出物料
    for (var i = 0; i < State.materials.length; i++) {             // 遍历缓存
      if (State.materials[i].id === id) { m = State.materials[i]; break; }  // 找到
    }
    if (!m) { toast('物料不存在', 'err'); return; }                // 没找到
  }
  /* 分类：自定义下拉（母类可折叠展开），当前值（编辑回显）格式为"母分类"或"母分类/子分类" */
  var selCat = m ? (m.sub ? m.cat + '/' + m.sub : (m.cat || '')) : '';   // 当前选中值
  catResetFold();                                                    // 折叠状态复位（全部收起）
  mfPhotoCamCancel();                                              // 清掉上次可能残留的摄像头流
  if (m) mfPhotos = (m.photos || []).slice();                      // 编辑时把已有照片装进暂存区
  else mfPhotos = [];                                              // 新增时清空
  /* 存放位置（组合框直接回显） */
  var locVal = m ? (m.loc || '') : '';                               // 当前存放位置

  openModal((m ? '编辑物料：' + escapeHtml(m.name) : '新增物料') +
    ' <span style="color:var(--danger);font-size:12px;font-weight:400;margin-left:8px">带 * 为必填；填得越全，模糊搜索越容易找到（支持拼音搜索）</span>', '' +
    '<form id="mat-form" onsubmit="saveMaterialForm(event, \'' + (id || '') + '\')">' +
    /* 1. 名称（聚焦时侧边弹出"怎么起名"提示） / 封装（联想输入，必填） */
      '<div class="form-row">' +
        '<div class="form-item" style="position:relative"><label>名称 <span class="req">*</span></label><input class="input" name="name" required maxlength="60" value="' + escapeHtml(m ? m.name : '') + '" placeholder="如：NE5532 音频运算放大器芯片" onfocus="mfNameTip(true)" onblur="mfNameTip(false)" />' +
          '<div class="mf-name-tip" id="mf-name-tip"><b>怎么起名：把最重要的信息写进名称</b><br>· 电阻/电容/电感/晶振/LED/蜂鸣器：<b>标称值/频率 + 封装 + 类型</b>，如"10KΩ 0805 贴片电阻"、"470uF 贴片电解电容"、"8MHz 插件晶振"、"5mm 插件 红色LED"、"2KHz 插件5V无源蜂鸣器"（贴片写具体封装；插件直接写"插件"二字）<br>· 芯片/单片机/模块/传感器/三极管/MOS：<b>完整型号 + 什么功能的元件</b>，如"DRV8870 电机驱动芯片"、"NE5532 音频运算放大器芯片"<br>· 排针/排母/端子等连接器：<b>间距 + P数 + 类型</b>，如"2.54mm 40P 排针"</div></div>' +
        '<div class="form-item" style="position:relative"><label>封装 <span class="req">*</span></label><input class="input" name="pkg" id="mf-pkg" required maxlength="60" value="' + escapeHtml(m ? (m.pkg || '') : '') + '" placeholder="如：DIP-8 / SOP-8 / 0805" oninput="mfPkgInput(this.value)" onfocus="mfPkgInput(this.value)" onblur="setTimeout(function(){var el=$(\'#mf-pkg-sug\');if(el)el.style.display=\'none\';},120)" /><div class="pkg-suggest" id="mf-pkg-sug"></div></div>' +
      '</div>' +
      /* 2. 分类（自定义下拉：母类折叠展开） / 丝印 */
      '<div class="form-row">' +
        '<div class="form-item" style="position:relative"><label>分类 <span class="req">*</span></label>' +
          '<input class="input" id="mf-cat-show" readonly autocomplete="off" placeholder="-- 点开选择，按母类折叠 --" style="cursor:pointer" onfocus="mfCatMenu(true)" onblur="setTimeout(function(){mfCatMenu(false)},150)" />' +
          '<input type="hidden" name="cat" id="mf-cat" />' +
          '<div id="mf-cat-menu" class="mf-cat-menu"></div>' +
          '<input class="input" name="cat2" id="mf-cat2" maxlength="40" placeholder="输入自定义分类，子分类用 / 隔开，如：传感器模块/超声波" style="display:none;margin-top:8px" /></div>' +
        '<div class="form-item"><label>丝印（元件上印的字）</label><input class="input" name="silk" maxlength="60" value="' + escapeHtml(m ? (m.silk || '') : '') + '" placeholder="如：HC-SR04 / 102" /></div>' +
      '</div>' +
      /* 3. 库存数量 / 库存预警线 / 单位（单位放最后，收窄） */
      '<div class="form-row">' +
        (m
          ? '<div class="form-item"><label>库存数量</label><input class="input" type="number" value="' + m.stock + '" readonly /><div class="form-hint">只能通过出入库修改</div></div>'
          : '<div class="form-item"><label>库存数量 <span class="req">*</span></label><input class="input" name="stock" type="number" min="1" step="1" value="" placeholder="请填写，如：10" required /><div class="form-hint">最少填 1，不能小于 1</div></div>') +
        /* 预警线：管理员可改；普通成员也保留输入框但禁用，数字在框内、小字提示在框下（与管理员同构） */
        (isAdminNow() ?
          '<div class="form-item"><label>库存预警线（低于此数标红提醒）</label><input class="input" name="minStock" type="number" min="0" step="1" value="' + (m ? (m.minStock || 0) : 5) + '" /><div class="form-hint">新增默认 5，系统会按用量自动微调</div></div>' :
          '<div class="form-item"><label>库存预警线（低于此数标红提醒）</label><input class="input" type="number" min="0" step="1" value="' + (m ? (m.minStock || 0) : 5) + '" disabled /><div class="form-hint">仅管理员可修改</div></div>') +
        '<div class="form-item" style="flex:0 1 120px"><label>单位</label><input class="input" name="unit" maxlength="10" value="' + escapeHtml(m ? (m.unit || '个') : '个') + '" placeholder="个/块/米" /></div>' +
      '</div>' +
      /* 4. 存放位置（组合框：下拉选货架/货柜，也可直接打字=自定义） / 位置编号 */
      '<div class="form-row">' +
        '<div class="form-item"><label>存放位置 <span class="req">*</span></label>' +
          '<div style="position:relative">' +
            '<input class="input" name="loc" id="mf-loc" required maxlength="40" autocomplete="off" value="' + escapeHtml(locVal) + '" placeholder="点右侧▮选择，或直接输入自定义位置" oninput="mfLocInput()" onfocus="mfLocMenu(true)" onblur="setTimeout(function(){mfLocMenu(false)},150)" />' +
            '<button type="button" class="mf-loc-btn" onclick="mfLocToggle(event)" tabindex="-1">▾</button>' +
            '<div id="mf-loc-menu" class="mf-loc-menu"></div>' +
          '</div>' +
        '</div>' +
        '<div class="form-item"><label id="mf-locno-label">位置编号 <span class="req">*</span></label><input class="input" name="locNo" id="mf-locno" maxlength="40" value="' + escapeHtml(m ? (m.locNo || '') : '') + '" placeholder="货柜：A30；货架：1-0-13（货架才用 - 分隔）" /></div>' +
      '</div>' +
      /* 5. 别称 / 标签 */
      '<div class="form-row">' +
        '<div class="form-item"><label>别称（搜索用，分号分隔）</label><input class="input" name="alias" maxlength="200" value="' + escapeHtml(m ? (m.alias || '') : '') + '" placeholder="如：超声波;超声;ultrasonic" /></div>' +
        '<div class="form-item"><label>标签（逗号分隔）</label><input class="input" name="tags" maxlength="120" value="' + escapeHtml(m ? ((m.tags || []).join(',')) : '') + '" placeholder="如：常用,小车必备,比赛" /></div>' +
      '</div>' +
      /* 6.5 数据手册链接（标签下一行） */
      '<div class="form-item"><label>数据手册链接</label><input class="input" name="datasheet" maxlength="300" value="' + escapeHtml(m ? (m.datasheet || '') : '') + '" placeholder="https://... （元件 PDF 数据手册，点击可跳转）" /></div>' +
      /* 7. 购买链接 / 供应商 / 单价 */
      '<div class="form-row">' +
        '<div class="form-item"><label>参考购买链接</label><input class="input" name="link" maxlength="300" value="' + escapeHtml(m ? (m.link || '') : '') + '" placeholder="https://... （可粘贴淘宝/立创商城链接）" /></div>' +
        '<div class="form-item"><label>供应商</label><input class="input" name="supplier" maxlength="60" value="' + escapeHtml(m ? (m.supplier || '') : '') + '" placeholder="如：立创商城 / 淘宝xx店" /></div>' +
        '<div class="form-item"><label>单价（元）</label><input class="input" name="price" type="number" step="0.01" min="0" value="' + (m ? (m.price || 0) : 0) + '" placeholder="0.00" /></div>' +
      '</div>' +
      /* 8. 实物照片（必填；选图 / 拍照各占一行，说明跟在按钮旁边） */
      '<div class="form-item"><label>实物照片 <span class="req">*</span><span style="font-weight:400;font-size:12px;color:var(--text-sub)">（最多 3 张，自动压缩存储，方便大家认物和 AI 识别参考）</span></label>' +
        '<div style="display:flex;flex-direction:column;gap:6px">' +
          '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
            '<label class="btn btn-outline btn-sm" style="cursor:pointer;margin:0">' + ICONS.image + ' 图片' +
              '<input type="file" accept="image/*" multiple style="display:none" onchange="mfPhotoAdd(this,\'pick\')" /></label>' +
            '<span style="font-size:12.5px;color:var(--text-sub)">点击上传图片，Ctrl+V 粘贴，或把图片拖到页面任意位置</span>' +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
            '<button type="button" class="btn btn-outline btn-sm" onclick="mfPhotoCamClick()">' + ICONS.camera + ' 拍照</button>' +
            '<input type="file" id="mf-file-cam" accept="image/*" multiple capture="environment" style="display:none" onchange="mfPhotoAdd(this,\'cam\')" />' +
            '<span style="font-size:12.5px;color:var(--text-sub)">手机直接调起系统相机，电脑上会在框内摄像头取景</span>' +
          '</div>' +
          '<div id="mf-photos" style="display:flex;gap:8px;flex-wrap:wrap"></div>' +
          '<div id="mf-cam-area" style="display:none;position:relative">' +
            '<video id="mf-cam-video" autoplay playsinline muted style="width:100%;border-radius:8px;max-height:220px"></video>' +
            '<div style="display:flex;gap:6px;margin-top:6px">' +
              '<button type="button" class="btn btn-sm btn-primary" style="flex:1" onclick="mfPhotoCamSnap()">拍照</button>' +
              '<button type="button" class="btn btn-sm" style="flex:1" onclick="mfPhotoCamCancel()">取消</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>' +
      /* 9. 用途描述 */
      '<div class="form-item"><label>用途描述（会被搜索到，也方便 AI 理解）</label><textarea class="textarea" name="desc" maxlength="500" placeholder="这个元件是干什么用的、用在什么项目上…">' + escapeHtml(String(m ? (m.desc || '') : '').replace(/<br\s*\/?>/gi, '\n')) + '</textarea></div>' +
    '</form>',
    '<button class="btn" onclick="closeModal()">取消</button>' +
    '<button class="btn btn-primary" onclick="$(\'#mat-form\').requestSubmit()">' + (m ? '保存修改' : '创建物料') + '</button>',
    'mid');

  /* 表单打开后：回显当前分类（并按需显示自定义输入框） */
  mfCatSetVal(selCat);
  if (m && m.loc) {                                                  // 回显存放位置（组合框直接显示）
    $('#mf-loc').value = m.loc;
  }
  mfLocInput();                                                      // 按位置设置编号必填态
  renderMfPhotos();                                                 // 渲染已有照片缩略图
  document.addEventListener('paste', mfPasteHandler);               // 支持 Ctrl+V 粘贴图片
}

/* 名称输入框聚焦 / 失焦：显示 / 隐藏侧边的"怎么起名"提示卡 */
function mfNameTip(show) {
  var t = $('#mf-name-tip');                                       // 提示卡
  if (t) t.style.display = show ? 'block' : 'none';                // 显隐
}

/* ===== 分类下拉（自定义菜单：母类可折叠展开） =====
   原生 select + optgroup 在多数浏览器里只会显示分组标题、不能折叠，
   所以用输入框 + 弹出菜单自己做：组头点击折叠/展开，选项点击选中。
   隐藏 input（name="cat"）负责参与表单提交，值是"母分类"或"母分类/子分类"。 */
var MF_CAT_OPEN = {};                                               // 各母类的展开状态（按名字记，true=展开）

/* 折叠状态复位：每次打开表单全部收起 */
function catResetFold() {
  MF_CAT_OPEN = {};                                                 // 清空 = 全部收起
}

/* 生成分类菜单 HTML（母类组头 + 展开后的选项；最后是"自定义…"入口） */
function mfCatMenuHtml() {
  var html = '';
  for (var i = 0; i < CAT_TREE.length; i++) {
    var g = CAT_TREE[i];
    var open = MF_CAT_OPEN[g.name] === true;                        // 这一组的展开状态
    var gq = escapeHtml(g.name).replace(/'/g, '&#39;');             // 组名（安全拼进 onclick）
    html += '<div class="mf-cat-ghead" onmousedown="event.preventDefault();mfCatToggle(\'' + gq + '\')">' + (open ? '▾ ' : '▸ ') + escapeHtml(g.name) + '</div>';  // 组头：点击折叠/展开（preventDefault 防止抢走输入框焦点导致菜单被 blur 收起）
    if (open) {                                                     // 展开了才显示选项
      html += '<div class="mf-cat-opt" onmousedown="mfCatPick(\'' + gq + '\')">' + escapeHtml(g.name) + '（不分子类）</div>';  // 母类本身也能选
      for (var j = 0; j < g.subs.length; j++) {
        var v = g.name + '/' + g.subs[j];                           // "母分类/子分类"
        var vq = escapeHtml(v).replace(/'/g, '&#39;');              // 选项值（安全拼进 onclick）
        html += '<div class="mf-cat-opt mf-cat-sub" onmousedown="mfCatPick(\'' + vq + '\')">' + escapeHtml(g.subs[j]) + '</div>';  // 子类只显示子类名
      }
    }
  }
  html += '<div class="mf-cat-opt" onmousedown="mfCatPick(\'自定义\')">自定义…</div>';  // 自定义入口
  return html;
}

/* 打开 / 关闭分类菜单 */
function mfCatMenu(show) {
  var menu = $('#mf-cat-menu');
  if (!menu) return;
  if (show) {
    menu.innerHTML = mfCatMenuHtml();                               // 每次打开按当前折叠状态重画
    menu.style.display = 'block';
  } else {
    menu.style.display = 'none';
  }
}

/* 折叠 / 展开某个母类组 */
function mfCatToggle(name) {
  MF_CAT_OPEN[name] = !MF_CAT_OPEN[name];                           // 翻转状态
  var menu = $('#mf-cat-menu');
  if (menu) menu.innerHTML = mfCatMenuHtml();                       // 重画菜单
}

/* 选中一个分类（收起菜单） */
function mfCatPick(v) {
  mfCatSetVal(v);                                                   // 写值 + 刷新显示
  mfCatMenu(false);                                                 // 收起
}

/* 设置分类的值：写隐藏 input、刷新显示框、按需显示自定义输入框 */
function mfCatSetVal(v) {
  var hid = $('#mf-cat');                                           // 隐藏 input（提交用）
  if (hid) hid.value = v;
  var show = $('#mf-cat-show');                                     // 显示框
  if (show) show.value = (v === '自定义') ? '自定义…' : v;
  mfCatCustom();                                                    // 自定义输入框显隐
}

/* 判断一个"母分类"或"母分类/子分类"是否在分类树里（AI 带入 / 回显用） */
function mfCatInTree(val) {
  var parts = String(val || '').split('/');                         // 拆出母类 + 子类
  for (var i = 0; i < CAT_TREE.length; i++) {
    if (CAT_TREE[i].name === parts[0]) {
      if (parts.length === 1) return true;                          // 只看母类：树里有就算
      var sub = parts.slice(1).join('/');                           // 子类（容错：值里可能还有斜杠）
      for (var j = 0; j < CAT_TREE[i].subs.length; j++) {
        if (CAT_TREE[i].subs[j] === sub) return true;
      }
    }
  }
  return false;
}

/* 分类选"自定义…"时显示自定义输入框（值可写"母分类"或"母分类/子分类"） */
function mfCatCustom() {
  var cat = $('#mf-cat') ? $('#mf-cat').value : '';                 // 当前分类值
  var inp = $('#mf-cat2');                                          // 自定义输入框
  if (inp) inp.style.display = (cat === '自定义') ? 'block' : 'none';  // 显隐
}

/* ===== 存放位置组合框 ===== */
var MF_LOC_OPTS = ['货架', '货柜'];
/* 打开/关闭下拉菜单 */
function mfLocMenu(show) {
  var menu = $('#mf-loc-menu');
  if (!menu) return;
  if (show) {
    var html = '';
    for (var i = 0; i < MF_LOC_OPTS.length; i++) {
      html += '<div class="mf-loc-opt" onmousedown="mfLocPick(\'' + MF_LOC_OPTS[i] + '\')">' + MF_LOC_OPTS[i] + '</div>';
    }
    html += '<div class="mf-loc-opt" onmousedown="mfLocPick(\'\',true)"><i>自定义（直接在框里输入即可）</i></div>';
    menu.innerHTML = html;
    menu.style.display = 'block';
  } else {
    menu.style.display = 'none';
  }
}
/* 点 ▾ 按钮切换 */
function mfLocToggle(e) {
  e.preventDefault();
  var menu = $('#mf-loc-menu');
  mfLocMenu(!menu || menu.style.display === 'none');
}
/* 选中标准项 / 自定义 */
function mfLocPick(v, custom) {
  var inp = $('#mf-loc');
  if (custom) { inp.value = ''; }
  else { inp.value = v; }
  inp.focus();
  mfLocInput();
  mfLocMenu(false);
}
/* 输入变化：标准位置→编号必填；自定义→编号选填 */
function mfLocInput() {
  var v = ($('#mf-loc').value || '').trim();
  var isStd = MF_LOC_OPTS.indexOf(v) >= 0;
  var lab = $('#mf-locno-label');
  if (lab) {
    lab.innerHTML = '位置编号 ' + (isStd
      ? '<span class="req">*</span>'
      : '<span style="font-size:12px;font-weight:400;color:var(--text-sub)">（自定义位置可不填）</span>');
  }
  mfLocMenu(false);
}

/* 封装联想输入：打字显示相似项（百度风格，命中部分主题色高亮），点选后仍可修改 */
function mfPkgInput(v) {
  var sug = $('#mf-pkg-sug');                                       // 候选容器
  if (!sug) return;                                                 // 表单没开
  var q = String(v || '').trim().toLowerCase();                    // 关键词
  var list = [];                                                    // 候选数组
  if (q) {                                                          // 有输入才联想
    for (var i = 0; i < State.materials.length; i++) {             // 遍历物料
      var p = State.materials[i].pkg;                               // 封装值
      if (p && list.indexOf(p) < 0 && p.toLowerCase().indexOf(q) >= 0) list.push(p);  // 包含匹配并去重
    }
    list.sort(function (a, b) { return a.localeCompare(b); });      // 排序
    if (list.length > 8) list = list.slice(0, 8);                   // 最多 8 条
  }
  if (!q || list.length === 0) { sug.style.display = 'none'; return; }  // 无候选收起
  var html = '';                                                    // 候选 HTML
  for (var j = 0; j < list.length; j++) {                          // 生成候选
    var p2 = list[j];                                               // 候选值
    var low = p2.toLowerCase();                                    // 小写
    var pos = low.indexOf(q);                                      // 命中位置
    var hl = '';                                                    // 高亮片段
    if (pos >= 0) {                                                 // 有命中
      hl = escapeHtml(p2.slice(0, pos)) + '<span style="color:var(--primary);font-weight:600">' + escapeHtml(p2.slice(pos, pos + q.length)) + '</span>' + escapeHtml(p2.slice(pos + q.length));
    } else { hl = escapeHtml(p2); }
    html += '<div class="ps-item" onmousedown="mfPkgPick(\'' + escapeHtml(p2).replace(/'/g, '&#39;') + '\')">' + hl + '</div>';
  }
  sug.innerHTML = html;                                             // 输出候选
  sug.style.display = 'block';                                      // 显示
}

/* 选中封装候选：填入输入框（光标到末尾，仍可继续修改），收起列表 */
function mfPkgPick(v) {
  var inp = $('#mf-pkg');                                           // 封装输入框
  if (inp) { inp.value = v; inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }  // 填入并定位末尾
  var sug = $('#mf-pkg-sug');                                       // 候选容器
  if (sug) sug.style.display = 'none';                             // 收起
}

/* ==================== 4.5 物料照片上传（暂存区） ==================== */

var mfPhotos = [];                                                   // 表单里待保存的照片（dataURL 数组，保存时写进物料）

/* 往表单里加照片：自动压缩后放进暂存区（兼容 input 元素 或 直接传 File） */
async function mfPhotoAdd(input, mode) {
  var files = [];
  if (input && input.files) { files = [].slice.call(input.files); }  // 元素：取文件列表
  else if (input) { files = [input]; }                               // 直接传 File（粘贴 / 拖拽）
  for (var i = 0; i < files.length; i++) {                           // 逐张处理
    await mfPhotoAddFile(files[i]);                                  // 单张入暂存区
  }
  if (input && input.files) input.value = '';                        // 清空控件（同一路径可重选）
  renderMfPhotos();                                                  // 刷新缩略图
}

/* 单张照片入暂存区（选图 / 拍照 / 粘贴 / 拖拽共用入口） */
async function mfPhotoAddFile(f) {
  if (!f || !f.type || f.type.indexOf('image') !== 0) { toast('请选择图片文件', 'warn'); return; }
  if (mfPhotos.length >= 3) { toast('最多上传 3 张照片', 'warn'); return; }  // 超出上限
  try {
    var dataUrl = await compressImage(f, 900);                       // 压缩成 900px 的 JPEG
    mfPhotos.push(dataUrl);                                          // 加入暂存区
    renderMfPhotos();                                                // 立即刷新缩略图（粘贴/拖拽/拍照都要走这里）
  } catch (err) {
    toast('图片处理失败：' + err.message, 'err');                     // 失败提示
  }
}

/* 物料表单打开期间 Ctrl+V 粘贴图片（落到实物照片） */
function mfPasteHandler(e) {
  if (!$('#mf-photos')) { document.removeEventListener('paste', mfPasteHandler); return; }  // 表单已关
  var items = e.clipboardData && e.clipboardData.items;               // 剪贴板内容
  if (!items) return;                                                 // 拿不到就不管
  for (var i = 0; i < items.length; i++) {                            // 逐项找图片
    if (items[i].type && items[i].type.indexOf('image') === 0) {      // 图片类型
      var f = items[i].getAsFile();                                   // 转成文件对象
      if (f) { mfPhotoAddFile(f); e.preventDefault(); }               // 加入实物照片并阻止默认
      break;                                                          // 只处理第一张
    }
  }
}

var MF_CAM_STREAM = null;                                            // 网页摄像头取景的媒体流
/* 拍照入口：手机→系统相机；电脑→网页摄像头取景（带超时保护，设备被占用时不卡死） */
function mfPhotoCamClick() {
  if (isMobileDevice()) { $('#mf-file-cam').click(); return; }      // 手机：系统相机
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    toast('当前环境不支持调用摄像头，可改用选图', 'err'); return;
  }
  var area = $('#mf-cam-area');
  if (area) area.style.display = 'block';                            // 显示取景区
  var timedOut = false;
  var timer = setTimeout(function () {                               // 8 秒打不开就放弃，防止无限挂起
    timedOut = true;
    mfPhotoCamCancel();
    toast('摄像头打开超时（可能被其他程序占用），可改用选图', 'err');
  }, 8000);
  navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280, max: 1600 } }, audio: false })
    .then(function (stream) {
      clearTimeout(timer);
      if (timedOut) { stream.getTracks().forEach(function (t) { t.stop(); }); return; }
      MF_CAM_STREAM = stream;                                        // 存流备用
      var v = $('#mf-cam-video');
      if (v) v.srcObject = stream;                                   // 喂入画面
    })
    .catch(function (err) {
      clearTimeout(timer);
      if (area) area.style.display = 'none';
      toast('无法打开摄像头：' + err.message + '，可改用选图', 'err');
    });
}
/* 取景中点"拍照"：截当前帧加入实物照片（限 1280 分辨率，整体兜错防闪退） */
function mfPhotoCamSnap() {
  try {
    var v = $('#mf-cam-video');
    if (!v || !v.videoWidth) { toast('摄像头还没就绪，请稍等', 'warn'); return; }
    var cw = v.videoWidth, ch = v.videoHeight;                      // 原始帧尺寸
    var sc = Math.min(1280 / cw, 1280 / ch, 1);                     // 最长边压到 1280
    var w = Math.round(cw * sc), h = Math.round(ch * sc);
    var canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    canvas.getContext('2d').drawImage(v, 0, 0, w, h);
    var blob = dataUrlToBlob(canvas.toDataURL('image/jpeg', 0.85)); // 截帧转 Blob
    mfPhotoCamCancel();                                             // 停流并收起取景区
    mfPhotoAddFile(blob);                                           // 走统一入暂存区（自动压缩）
    toast('已拍照，可继续添加或保存', 'ok');
  } catch (err) {
    mfPhotoCamCancel();                                             // 出错也收摊，不卡界面
    toast('拍照失败：' + err.message + '，可改用选图', 'err');
  }
}
/* 取消取景：停流收起 */
function mfPhotoCamCancel() {
  if (MF_CAM_STREAM) { MF_CAM_STREAM.getTracks().forEach(function (t) { t.stop(); }); MF_CAM_STREAM = null; }
  var area = $('#mf-cam-area');
  if (area) area.style.display = 'none';
  var v = $('#mf-cam-video');
  if (v) v.srcObject = null;
}
/* dataURL 转 Blob（摄像头截帧用） */
function dataUrlToBlob(d) {
  var parts = d.split(',');
  var mime = (parts[0].match(/:(.*?);/) || [])[1] || 'image/jpeg';
  var bin = atob(parts[1]);
  var arr = new Uint8Array(bin.length);
  for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

/* 删除暂存区里的某张照片 */
function mfPhotoRemove(idx) {
  mfPhotos.splice(idx, 1);                                           // 按下标移除
  renderMfPhotos();                                                  // 刷新缩略图
}

/* 渲染照片缩略图（小图点击放大 + 右上角删除按钮） */
function renderMfPhotos() {
  var box = $('#mf-photos');                                         // 容器
  if (!box) return;                                                  // 表单没打开
  var html = '';                                                     // 输出
  for (var i = 0; i < mfPhotos.length; i++) {                        // 逐张生成
    html += '<div style="position:relative;width:64px;height:64px;border-radius:8px;overflow:hidden;border:1px solid var(--border)">' +
      '<img src="' + mfPhotos[i] + '" title="点击查看大图" onclick="mfPhotoPreview(' + i + ')" style="width:100%;height:100%;object-fit:cover;cursor:zoom-in" />' +          // 缩略图（可点击放大）
      '<span onclick="mfPhotoRemove(' + i + ')" style="position:absolute;top:0;right:0;background:rgba(0,0,0,.55);color:#fff;font-size:11px;line-height:16px;width:16px;text-align:center;cursor:pointer;border-radius:0 0 0 6px">×</span>' +  // 删除角标
      '</div>';
  }
  box.innerHTML = html;                                              // 输出
}

/* 表单内查看大图：只关闭大图弹窗，不影响后面的编辑表单 */
function mfPhotoPreview(idx) {
  if (!mfPhotos || !mfPhotos[idx]) return;                           // 图片不存在就不弹
  openModal('实物照片 ' + (idx + 1) + ' / ' + mfPhotos.length,        // 标题
    '<img src="' + mfPhotos[idx] + '" style="width:100%;border-radius:10px" />',  // 大图
    '<button class="btn" onclick="closeModal()">关闭</button>',
    false, true);                                                    // keepPrev=true：叠在编辑表单上方，关掉后表单还在
}

/* 保存物料表单（新增或编辑共用） */
async function saveMaterialForm(e, id) {
  e.preventDefault();                                               // 阻止表单默认提交刷新页面
  var f = e.target;                                                 // 表单元素
  var fd = new FormData(f);                                         // 收集所有字段
  var unit = String(fd.get('unit') || '').trim() || '个';            // 单位（直接输入）
  var name = String(fd.get('name') || '').trim();                   // 物料名（必填）
  if (!name) { toast('请填写物料名称', 'err'); return; }             // 兜底校验
  var initStock = parseInt(fd.get('stock') || 0, 10) || 0;           // 新增时的初始库存
  if (!id && !(initStock >= 1)) { toast('请填写库存数量（不能小于 1）', 'err'); return; }  // 新增物料：必填且下限为 1
  /* 组装/更新物料对象 */
  var m;                                                            // 目标物料
  if (id) {                                                         // 编辑模式
    for (var i = 0; i < State.materials.length; i++) {              // 从缓存找
      if (State.materials[i].id === id) { m = State.materials[i]; break; }
    }
    if (!m) { toast('物料不存在', 'err'); return; }                  // 没找到
  } else {                                                          // 新增模式
    m = { id: uid('mat'), model: '', stock: initStock, createdAt: Date.now() };  // 型号字段已并入名称，新物料 model 留空；初始库存用已校验的值
  }
  m.name = name;                                                    // 逐字段赋值（型号信息直接写进名称，不再单列）
  /* 分类（母/子合并成一个下拉）：值是"母分类"或"母分类/子分类"，拆开存 */
  var catPick = String(fd.get('cat') || '');                        // 分类下拉的值
  if (catPick === '自定义') {                                       // 选了"自定义…"就取输入框的值
    catPick = String(fd.get('cat2') || '').trim();
    if (!catPick) { toast('请填写自定义分类名', 'err'); return; }    // 没填就拦下
  }
  if (!catPick) { toast('请选择分类', 'err'); return; }              // 分类必填
  var slashPos = catPick.indexOf('/');                              // 拆分母分类 / 子分类
  m.cat = (slashPos >= 0 ? catPick.slice(0, slashPos) : catPick).trim();  // 斜杠前 = 母分类
  m.sub = slashPos >= 0 ? catPick.slice(slashPos + 1).trim() : '';  // 斜杠后 = 子分类（没有就空）
  m.unit = unit;                                                    // 单位
  m.price = parseFloat(fd.get('price') || 0) || 0;                  // 单价
  /* 预警线只有管理员能改：管理员以表单值为准；普通成员编辑时保持原值、新增给默认值 5 */
  if (isAdminNow()) {
    m.minStock = parseInt(fd.get('minStock') || 0, 10) || 0;           // 管理员：以表单填写为准（0 = 不预警）
  } else {
    m.minStock = id ? (m.minStock || 0) : 5;                           // 成员：编辑不动原值；新增用默认预警线 5
  }
  var locIn = String(fd.get('loc') || '').trim();                    // 存放位置（组合框直接输入）
  if (!locIn) { toast('请填写或选择存放位置', 'err'); return; }      // 位置必填
  m.loc = locIn;                                                     // 位置
  m.locNo = String(fd.get('locNo') || '').trim();                   // 位置编号
  /* 货架/货柜：位置编号必填；自定义位置：编号选填 */
  if (MF_LOC_OPTS.indexOf(m.loc) >= 0 && !m.locNo) {
    toast('选择了货架/货柜，请填写位置编号', 'err'); return;
  }
  m.pkg = String(fd.get('pkg') || '').trim();                       // 封装
  if (!m.pkg) { toast('请填写封装', 'err'); return; }                // 封装必填
  if (mfPhotos.length === 0) { toast('请至少添加一张实物照片（选图 / 拍照 / 粘贴均可）', 'err'); return; }  // 实物照片必填
  m.silk = String(fd.get('silk') || '').trim();                     // 丝印
  m.alias = String(fd.get('alias') || '').trim();                   // 别称
  m.supplier = String(fd.get('supplier') || '').trim();             // 供应商
  m.link = String(fd.get('link') || '').trim();                     // 购买链接
  m.datasheet = String(fd.get('datasheet') || '').trim();           // 数据手册链接
  m.desc = String(fd.get('desc') || '').trim();                     // 描述
  m.tags = String(fd.get('tags') || '').split(/[,，;；]/)           // 标签拆分（兼容中英文逗号分号）
    .map(function (t) { return t.trim(); })                         // 去首尾空格
    .filter(function (t) { return t.length > 0; });                  // 去空项
  if (!id) m.code = nextMaterialCode(m.cat);                         // 新增时自动生成编号
  m.photos = mfPhotos.slice(0, 3);                                   // 实物照片（最多 3 张，压缩后约几十 KB 一张）
  m.updatedAt = Date.now();                                          // 更新时间
  delete m._search;                                                  // 清掉内存索引再入库
  /* 分类（含自定义）先写进分类树并持久化，再保存物料：
     这样物料库筛选、系统设置 → 分类管理能立刻看到新分类，多端同步也会把它一起传上去 */
  await ensureCustomCat(m.cat, m.sub);                               // 自定义分类同步进分类树
  await DB.put('materials', m);                                      // 写库
  /* 新增物料：把"初始库存"同时写成一条「库存调整」流水，当作对账的期初锚点。
     为什么必须写：库存对账是靠 records 流水反推出来的（期初值 + 之后每笔增减），
     没有这条起点记录就算不出真实库存，物料会一直挂在"缺少期初锚点"清单里。
     老物料当年只把初始库存写进了 stock 字段、没留流水，只能靠
     Reconcile.seedAnchors() 事后补种；从现在起新建的物料自带锚点，天生可对账。
     记录 id 固定为 'anchor-物料id'：多台设备各自建一次也只会是同一条，不会重复。
     isNew 标记：界面展示为"新增物料"、成员统计计入入库次数（内部类型仍是 adjust，
     对账引擎靠它当绝对赋值的锚点，不能改成 in）。 */
  if (!id) {
    var anchorTs = Date.now();                                       // 同一个时间戳，before/after 才对得上
    await DB.put('records', {
      id: 'anchor-' + m.id,                                          // 固定编号（多端不会重复补）
      materialId: m.id,                                              // 所属物料
      materialName: m.name,                                          // 冗余物料名（物料删除后仍可查）
      unit: m.unit || '',                                            // 单位
      type: 'adjust',                                                // 类型：库存调整（绝对赋值，正好当起点）
      isNew: true,                                                   // 标记：这是新增物料的建档记录（展示为"新增物料"，统计算入库）
      qty: m.stock || 0,                                             // 期初数量
      price: 0,                                                      // 不涉及金额
      operator: Auth.user ? Auth.user.username : '未知',              // 建档人
      project: '',                                                   // 不关联项目
      remark: '期初库存：建档时的初始数量（对账起点）',                 // 备注
      before: 0,                                                     // 起点之前视为 0
      after: m.stock || 0,                                           // 起点值 = 初始库存
      seeded: true,                                                  // 标记：这是期初锚点
      time: anchorTs,                                                // 时间
      createdAt: anchorTs,                                           // 创建时间（多设备同步用）
      updatedAt: anchorTs                                            // 修改时间（多设备同步用）
    });
  }
  await Log.add(id ? '编辑物料' : '新增物料', name + '（' + m.code + '）');  // 日志
  await State.refreshMaterials();                                    // 刷新缓存与索引
  closeModal();                                                      // 关弹窗
  toast(id ? '物料已更新' : '物料已创建', 'ok');                       // 提示
  refreshCurrentPage();                                              // 刷新当前页（在列表页回列表，在详情页回详情）
}

/* 把物料用到的分类写进分类树并持久化（应用启动时会自动加载，"系统设置"页也能维护）
   返回 true 表示分类树有变化并已保存；没有变化就不写库，避免无谓同步 */
async function ensureCustomCat(cat, sub) {
  cat = String(cat || '').trim();                                    // 母分类去空格
  sub = String(sub || '').trim();                                    // 子分类去空格
  if (!cat) return false;                                            // 没有母分类就不用处理
  var node = null;                                                   // 先找有没有同名母分类节点
  for (var i = 0; i < CAT_TREE.length; i++) {
    if (CAT_TREE[i].name === cat) { node = CAT_TREE[i]; break; }     // 找到
  }
  var changed = false;                                               // 分类树是否有变化
  if (!node) {                                                       // 没有就新建一个
    CAT_TREE.push({ name: cat, subs: [] });                          // 追加到树尾
    node = CAT_TREE[CAT_TREE.length - 1];                            // 拿到新节点
    changed = true;                                                  // 标记有变化
  }
  if (sub && node.subs.indexOf(sub) < 0) {                           // 子类不存在就追加
    node.subs.push(sub);
    changed = true;                                                  // 标记有变化
  }
  if (changed) await DB.setSetting('categoryTree', CAT_TREE);        // 有变化才持久化到设置表
  return changed;                                                    // 返回是否发生了改动
}

/* ==================== 5. 物料详情页 ==================== */

async function pageMaterialDetail(id) {
  var m = null;                                                       // 目标物料
  for (var i = 0; i < State.materials.length; i++) {                  // 缓存中找
    if (State.materials[i].id === id) { m = State.materials[i]; break; }
  }
  if (!m) {                                                           // 没找到（可能被删）
    $('#page').innerHTML = '<div class="empty"><div class="e-ico">' + ICONS.search + '</div>物料不存在或已删除<br><br><button class="btn btn-outline" onclick="gotoPage(\'materials\')">返回物料库</button></div>';
    return;                                                           // 结束
  }
  var records = await DB.all('records');                              // 全部记录
  var mine = [];                                                      // 本物料记录
  for (var r = 0; r < records.length; r++) {                          // 遍历
    if (records[r].materialId === id && !records[r].deleted) mine.push(records[r]);          // 收集本物料的
  }
  mine.sort(function (a, b) { return b.time - a.time; });              // 按时间倒序
  var recByIdM = {};                                                    // 记录 id 索引（跳转原记录时显示类型+日期）
  for (var m2 = 0; m2 < mine.length; m2++) { recByIdM[mine[m2].id] = mine[m2]; }

  /* 时间线 HTML */
  var tl = '';                                                         // 输出
  for (var t = 0; t < mine.length; t++) {                              // 遍历记录
    var rec = mine[t];                                                 // 当前记录
    var tp = recTypeView(rec);                                         // 类型信息（新增物料的锚点显示为"新增物料"）
    tl += '<div id="rec-row-' + rec.id + '" class="tl-item tl-' + rec.type + (isNewAnchor(rec) ? ' tl-new' : '') + '"' + (rec.revoked ? ' style="opacity:.55"' : '') + '>' +  // 类型决定圆点颜色（新增物料用绿点）；已撤回整条变淡
      '<div class="tl-head">' +
        '<span class="badge ' + tp.badge + '">' + tp.label + '</span>' + (rec.revoked && rec.revokedByRecord
          ? ' <span class="badge badge-jump" style="color:var(--danger);background:rgba(220,38,38,.1)" title="点击跳转冲销记录" onclick="gotoRecord(\'' + rec.revokedByRecord + '\')">已撤回 ↗</span>'
          : (rec.revoked ? ' <span class="badge badge-gray">已撤回</span>' : '')) +
        '<b>' + (rec.type === 'adjust' ? (isNewAnchor(rec) ? '新增物料 · 初始库存 ' + rec.qty : '库存调整为 ' + rec.qty)
          : rec.type === 'revoke' ? (isInType(rec.revokesType) ? '−' : isOutType(rec.revokesType) ? '+' : '→') + rec.qty + ' ' + escapeHtml(rec.unit || m.unit || '')
          : (tp.sign > 0 ? '+' : '−') + rec.qty + ' ' + escapeHtml(rec.unit || m.unit || '')) + '</b>' +
        '<span class="tl-time">' + fmtDate(rec.time) + '</span>' +
      '</div>' +
      '<div class="tl-body">' +
        '操作人：' + escapeHtml(rec.operator) +                        // 谁
        (rec.project ? ' · 项目：' + escapeHtml(rec.project) : '')      // 什么项目
        + (rec.type === 'revoke'
          ? ' · 原记录：<span class="badge badge-jump" style="color:' + (isInType(rec.revokesType) ? 'var(--success)' : isOutType(rec.revokesType) ? 'var(--info)' : 'var(--text-sub)') + ';background:' + (isInType(rec.revokesType) ? 'rgba(22,163,74,.12)' : isOutType(rec.revokesType) ? 'rgba(2,132,199,.12)' : 'var(--bg-hover)') + '" title="点击跳转原记录" onclick="gotoRecord(\'' + rec.revokesId + '\')">' + (RECORD_TYPES[rec.revokesType] || { label: rec.revokesType }).label + (recByIdM[rec.revokesId] ? '（' + fmtDateShort(recByIdM[rec.revokesId].time) + '）' : '') + ' ↙</span>'
          : (rec.remark ? ' · ' + escapeHtml(rec.remark) : ''))           // 备注
        + ' · 库存 ' + (rec.before !== undefined ? rec.before + ' → ' + rec.after : '') +  // 库存变化
        (canOperateRecord(rec)
          ? (rec.revoked
            ? '<br><button class="btn btn-sm" style="margin-top:6px;background:' + (isInType(rec.type) ? 'var(--success)' : isOutType(rec.type) ? 'var(--info)' : 'var(--text-sub)') + ';color:#fff" onclick="cancelRevokeRecord(\'' + rec.id + '\')">取消撤回</button>'
            : (rec.type === 'revoke' ? '' : '<br><button class="btn btn-sm btn-danger" style="margin-top:6px" onclick="revokeRecord(\'' + rec.id + '\')">撤回</button>'))
          : '') +
      '</div>' +
      '</div>';
  }
  if (mine.length === 0) tl = '<div class="empty">暂无出入库记录</div>';  // 空状态

  /* 库存状态徽章 */
  var stockHtml = m.minStock && m.stock <= m.minStock
    ? '<span class="badge badge-red">' + m.stock + ' ' + escapeHtml(m.unit || '') + ' · 低于警戒线</span>'
    : '<span class="badge badge-green">' + m.stock + ' ' + escapeHtml(m.unit || '') + '</span>';

  /* 输出详情页 */
  $('#page').innerHTML =
    '<div class="breadcrumb"><a onclick="gotoPage(\'materials\')">物料库</a><a onclick="gotoPage(\'materials\');filterByCat(\'' + escapeHtml(m.cat) + '\')">' + escapeHtml(m.cat) + '</a><span class="cur">' + escapeHtml(m.name) + '</span></div>' +
    '<div class="card">' +
      '<div class="detail-head">' +
        '<div class="d-info">' +
          '<div class="d-name">' + escapeHtml(m.name) + '</div>' +
          '<div style="margin-top:6px;color:var(--text-sub)">' +
            (m.model ? escapeHtml(m.model) + ' · ' : '') + escapeHtml(m.cat) + (m.sub ? ' / ' + escapeHtml(m.sub) : '') +
            ' ' + (m.tags || []).map(function (t) { return '<span class="tag-chip" style="margin-left:4px">' + escapeHtml(t) + '</span>'; }).join(' ') +
          '</div>' +
        '</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
          '<button class="btn btn-success" onclick="openStockIOModal(\'' + m.id + '\',\'in\')">' + ICONS.plus + '入库</button>' +
          '<button class="btn btn-blue" onclick="openStockIOModal(\'' + m.id + '\',\'out\')">' + ICONS.out + '出库</button>' +
          (Auth.can('manage')
            ? '<button class="btn btn-outline" onclick="openMaterialForm(\'' + m.id + '\')">' + ICONS.edit + '编辑</button>' +
              '<button class="btn btn-outline" style="color:var(--danger)" onclick="deleteMaterial(\'' + m.id + '\')">' + ICONS.trash + '删除</button>'
            : '') +
          '<button class="btn btn-outline" onclick="detailBack()">' + ICONS.back + detailBackLabel() + '</button>' +
        '</div>' +
      '</div>' +
    '</div>' +
    '<div class="grid-2">' +
      /* 左列：档案信息 + AI 介绍 */
      '<div>' +
      '<div class="card"><div class="card-title">档案信息</div><div class="kv-list">' +
        '<div class="kv"><span class="k">封装</span><span class="v">' + escapeHtml(m.pkg || '-') + '</span></div>' +
        '<div class="kv"><span class="k">丝印</span><span class="v">' + escapeHtml(m.silk || '-') + '</span></div>' +
        '<div class="kv"><span class="k">当前库存</span><span class="v">' + stockHtml + '</span></div>' +
        '<div class="kv"><span class="k">位置</span><span class="v">' + (canSeeLoc(m.id) ? locBadge(m.loc, m.locNo) : '<span style="color:var(--text-sub)">🔒 做有效出入库后可见</span>') + '</span></div>' +
        '<div class="kv"><span class="k">别称</span><span class="v">' + escapeHtml(m.alias || '-') + '</span></div>' +
        '<div class="kv"><span class="k">分类</span><span class="v">' + escapeHtml(m.cat || '-') + (m.sub ? ' · ' + escapeHtml(m.sub) : '') + '</span></div>' +
        '<div class="kv"><span class="k">标签</span><span class="v">' + ((m.tags || []).length ? m.tags.map(function (t) { return escapeHtml(t); }).join('、') : '-') + '</span></div>' +
        '<div class="kv"><span class="k">数据手册</span><span class="v">' + (m.datasheet ? '<a href="' + escapeHtml(m.datasheet) + '" target="_blank" rel="noopener">' + ICONS.link + ' 打开数据手册</a>' : '未填') + '</span></div>' +
        /* 单价涉及钱：仅管理员可见这一行 */
        '<div class="kv"><span class="k">单价</span><span class="v">' + fmtMoney(m.price) + '</span></div>' +
        '<div class="kv"><span class="k">供应商</span><span class="v">' + escapeHtml(m.supplier || '-') + '</span></div>' +
        '<div class="kv"><span class="k">购买链接</span><span class="v">' + (m.link ? '<a href="' + escapeHtml(m.link) + '" target="_blank" rel="noopener">' + ICONS.link + ' 打开链接</a>' : '未填') + '</span></div>' +
        '<div class="kv"><span class="k">库存预警线</span><span class="v">' + m.minStock + ' ' + escapeHtml(m.unit || '') + '</span></div>' +
        '<div class="kv"><span class="k">创建时间</span><span class="v">' + fmtDate(m.createdAt) + '</span></div>' +
      '</div></div>' +
      /* 实物照片卡（没传照片就不显示这块） */
      ((m.photos && m.photos.length)
        ? '<div class="card"><div class="card-title">实物照片（点击放大）</div><div style="display:flex;gap:10px;flex-wrap:wrap">' +
          m.photos.map(function (p, idx) {
            return '<img src="' + p + '" onclick="matPhotoView(\'' + m.id + '\',' + idx + ')" style="width:110px;height:110px;object-fit:cover;border-radius:10px;border:1px solid var(--border);cursor:zoom-in" />';
          }).join(' ') +
          '</div></div>'
        : '') +
      '<div class="card"><div class="card-title">用途说明' +
        '<button class="btn btn-sm btn-outline" style="margin-left:auto" onclick="aiExplainMaterial(\'' + m.id + '\')">' + ICONS.ai + ' AI 生成介绍</button></div>' +
        '<div id="ai-intro" style="font-size:13.5px;line-height:1.8">' + (m.desc ? escapeHtml(String(m.desc).replace(/<br\s*\/?>/gi, '\n')).replace(/\n/g, '<br>') : '<span style="color:var(--text-sub)">点击"AI 生成介绍"自动写用途说明（需在设置中配置 AI；未配置时会提示）</span>') + '</div>' +
      '</div>' +
      '</div>' +
      /* 右列：时间线 */
      '<div class="card"><div class="card-title">历史追溯 · 全链路记录（共 ' + mine.length + ' 条）</div><div class="timeline">' + tl + '</div></div>' +
    '</div>';
}

/* ==================== 5.5 物料详情卡片（非物料库页面以卡片弹出） ==================== */
var MDMState = { id: '' };

/* 从配料/项目领料/统计/识别等页面点物料名：详情以卡片形式在原页面弹出，不跳转、不污染物料库"上次停留"
   若当前已有来源弹窗（配料/识别弹窗），先隐藏保留，详情卡片叠在上层，关闭后来源弹窗原样恢复 */
async function openMaterialDetailModal(id) {
  var m = null;
  for (var i = 0; i < State.materials.length; i++) {
    if (State.materials[i].id === id) { m = State.materials[i]; break; }
  }
  if (!m) m = await DB.get('materials', id);                        // 兜底：回收站软删除物料不在内存列表
  if (!m) { toast('物料不存在', 'err'); return; }
  MDMState.id = id;
  var records = await DB.all('records');
  var mine = [];
  for (var r = 0; r < records.length; r++) {
    if (records[r].materialId === id && !records[r].deleted) mine.push(records[r]);
  }
  mine.sort(function (a, b) { return b.time - a.time; });
  var recByIdM = {};
  for (var m2 = 0; m2 < mine.length; m2++) recByIdM[mine[m2].id] = mine[m2];
  /* 时间线（与详情页一致） */
  var tl = '';
  for (var t = 0; t < mine.length; t++) {
    var rec = mine[t];
    var tp = recTypeView(rec);                                         // 类型（新增物料的锚点显示为"新增物料"）
    tl += '<div id="mdm-rec-' + rec.id + '" class="tl-item tl-' + rec.type + (isNewAnchor(rec) ? ' tl-new' : '') + '"' + (rec.revoked ? ' style="opacity:.55"' : '') + '>' +
      '<div class="tl-head">' +
        '<span class="badge ' + tp.badge + '">' + tp.label + '</span>' + (rec.revoked && rec.revokedByRecord
          ? ' <span class="badge badge-jump" style="color:var(--danger);background:rgba(220,38,38,.1)" title="点击跳转冲销记录" onclick="gotoRecord(\'' + rec.revokedByRecord + '\')">已撤回 ↗</span>'
          : (rec.revoked ? ' <span class="badge badge-gray">已撤回</span>' : '')) +
        '<b>' + (rec.type === 'adjust' ? (isNewAnchor(rec) ? '新增物料 · 初始库存 ' + rec.qty : '库存调整为 ' + rec.qty)
          : rec.type === 'revoke' ? (isInType(rec.revokesType) ? '−' : isOutType(rec.revokesType) ? '+' : '→') + rec.qty + ' ' + escapeHtml(rec.unit || m.unit || '')
          : (tp.sign > 0 ? '+' : '−') + rec.qty + ' ' + escapeHtml(rec.unit || m.unit || '')) + '</b>' +
        '<span class="tl-time">' + fmtDate(rec.time) + '</span>' +
      '</div>' +
      '<div class="tl-body">' +
        '操作人：' + escapeHtml(rec.operator) +
        (rec.project ? ' · 项目：' + escapeHtml(rec.project) : '')
        + (rec.type === 'revoke'
          ? ' · 原记录：<span class="badge badge-jump" style="color:' + (isInType(rec.revokesType) ? 'var(--success)' : isOutType(rec.revokesType) ? 'var(--info)' : 'var(--text-sub)') + ';background:' + (isInType(rec.revokesType) ? 'rgba(22,163,74,.12)' : isOutType(rec.revokesType) ? 'rgba(2,132,199,.12)' : 'var(--bg-hover)') + '" title="点击跳转原记录" onclick="gotoRecord(\'' + rec.revokesId + '\')">' + (RECORD_TYPES[rec.revokesType] || { label: rec.revokesType }).label + (recByIdM[rec.revokesId] ? '（' + fmtDateShort(recByIdM[rec.revokesId].time) + '）' : '') + ' ↙</span>'
          : (rec.remark ? ' · ' + escapeHtml(rec.remark) : ''))
        + ' · 库存 ' + (rec.before !== undefined ? rec.before + ' → ' + rec.after : '') +
        (canOperateRecord(rec)
          ? (rec.revoked
            ? '<br><button class="btn btn-sm" style="margin-top:6px;background:' + (isInType(rec.type) ? 'var(--success)' : isOutType(rec.type) ? 'var(--info)' : 'var(--text-sub)') + ';color:#fff" onclick="cancelRevokeRecord(\'' + rec.id + '\')">取消撤回</button>'
            : (rec.type === 'revoke' ? '' : '<br><button class="btn btn-sm btn-danger" style="margin-top:6px" onclick="revokeRecord(\'' + rec.id + '\')">撤回</button>'))
          : '') +
      '</div>' +
      '</div>';
  }
  if (mine.length === 0) tl = '<div class="empty">暂无出入库记录</div>';
  var stockHtml = m.minStock && m.stock <= m.minStock
    ? '<span class="badge badge-red">' + m.stock + ' ' + escapeHtml(m.unit || '') + ' · 低于警戒线</span>'
    : '<span class="badge badge-green">' + m.stock + ' ' + escapeHtml(m.unit || '') + '</span>';
  /* 头部卡 */
  var headCard = '<div class="card" style="margin-bottom:14px"><div class="detail-head"><div class="d-info">' +
      '<div class="d-name">' + escapeHtml(m.name) + '</div>' +
      '<div style="margin-top:6px;color:var(--text-sub)">' +
        (m.model ? escapeHtml(m.model) + ' · ' : '') + escapeHtml(m.cat) + (m.sub ? ' / ' + escapeHtml(m.sub) : '') +
        ' ' + (m.tags || []).map(function (t) { return '<span class="tag-chip" style="margin-left:4px">' + escapeHtml(t) + '</span>'; }).join(' ') +
      '</div></div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' + stockHtml + '</div>' +
    '</div></div>';
  /* 主体 grid-2：左档案+照片+用途，右时间线 */
  var main = '<div class="grid-2">' +
      '<div>' +
      '<div class="card"><div class="card-title">档案信息</div><div class="kv-list">' +
        '<div class="kv"><span class="k">封装</span><span class="v">' + escapeHtml(m.pkg || '-') + '</span></div>' +
        '<div class="kv"><span class="k">丝印</span><span class="v">' + escapeHtml(m.silk || '-') + '</span></div>' +
        '<div class="kv"><span class="k">当前库存</span><span class="v">' + stockHtml + '</span></div>' +
        '<div class="kv"><span class="k">位置</span><span class="v">' + (canSeeLoc(m.id) ? locBadge(m.loc, m.locNo) : '<span style="color:var(--text-sub)">🔒 做有效出入库后可见</span>') + '</span></div>' +
        '<div class="kv"><span class="k">别称</span><span class="v">' + escapeHtml(m.alias || '-') + '</span></div>' +
        '<div class="kv"><span class="k">分类</span><span class="v">' + escapeHtml(m.cat || '-') + (m.sub ? ' · ' + escapeHtml(m.sub) : '') + '</span></div>' +
        '<div class="kv"><span class="k">标签</span><span class="v">' + ((m.tags || []).length ? m.tags.map(function (t) { return escapeHtml(t); }).join('、') : '-') + '</span></div>' +
        '<div class="kv"><span class="k">数据手册</span><span class="v">' + (m.datasheet ? '<a href="' + escapeHtml(m.datasheet) + '" target="_blank" rel="noopener">' + ICONS.link + ' 打开数据手册</a>' : '未填') + '</span></div>' +
        '<div class="kv"><span class="k">单价</span><span class="v">' + fmtMoney(m.price) + '</span></div>' +
        '<div class="kv"><span class="k">供应商</span><span class="v">' + escapeHtml(m.supplier || '-') + '</span></div>' +
        '<div class="kv"><span class="k">购买链接</span><span class="v">' + (m.link ? '<a href="' + escapeHtml(m.link) + '" target="_blank" rel="noopener">' + ICONS.link + ' 打开链接</a>' : '未填') + '</span></div>' +
        '<div class="kv"><span class="k">库存预警线</span><span class="v">' + m.minStock + ' ' + escapeHtml(m.unit || '') + '</span></div>' +
        '<div class="kv"><span class="k">创建时间</span><span class="v">' + fmtDate(m.createdAt) + '</span></div>' +
      '</div></div>' +
      ((m.photos && m.photos.length)
        ? '<div class="card"><div class="card-title">实物照片（点击放大）</div><div style="display:flex;gap:10px;flex-wrap:wrap">' +
          m.photos.map(function (p, idx) {
            return '<img src="' + p + '" onclick="matPhotoView(\'' + m.id + '\',' + idx + ')" style="width:110px;height:110px;object-fit:cover;border-radius:10px;border:1px solid var(--border);cursor:zoom-in" />';
          }).join(' ') +
          '</div></div>'
        : '') +
      '<div class="card"><div class="card-title">用途说明' +
        '<button class="btn btn-sm btn-outline" style="margin-left:auto" onclick="aiExplainMaterial(\'' + m.id + '\')">' + ICONS.ai + ' AI 生成介绍</button></div>' +
        '<div id="ai-intro" style="font-size:13.5px;line-height:1.8">' + (m.desc ? escapeHtml(String(m.desc).replace(/<br\s*\/?>/gi, '\n')).replace(/\n/g, '<br>') : '<span style="color:var(--text-sub)">点击"AI 生成介绍"自动写用途说明（需在设置中配置 AI；未配置时会提示）</span>') + '</div>' +
      '</div>' +
      '</div>' +
      '<div class="card"><div class="card-title">历史追溯 · 全链路记录（共 ' + mine.length + ' 条）</div><div class="timeline">' + tl + '</div></div>' +
    '</div>';
  /* 来源弹窗（配料/识别弹窗）先隐藏保留，详情卡片叠层打开 */
  var prevMask = $('#modal-mask');
  if (prevMask) prevMask.style.display = 'none';
  /* 底部不放任何按钮；右上角 × 改为"返回"（有来源弹窗则恢复来源弹窗，否则关闭卡片） */
  var mask = openModal(escapeHtml(m.name), headCard + main, '', true, true);
  var xBtn = mask.querySelector('.modal-head .icon-btn');
  if (xBtn) {
    xBtn.removeAttribute('onclick');
    xBtn.title = '返回';
    xBtn.innerHTML = ICONS.back;
    xBtn.onclick = mdmClose;
  }
}

/* 关闭详情卡片：移除本层，恢复隐藏的来源弹窗（配料/识别弹窗原样回来） */
function mdmClose() {
  var masks = document.querySelectorAll('.modal-mask');
  if (masks.length) masks[masks.length - 1].remove();
  var prev = masks.length >= 2 ? masks[masks.length - 2] : null;
  if (prev) prev.style.display = '';
}

/* 大图查看弹窗：点击详情页缩略图时打开 */
function matPhotoView(id, idx) {
  var m = null;                                                      // 找目标物料
  for (var i = 0; i < State.materials.length; i++) {
    if (State.materials[i].id === id) { m = State.materials[i]; break; }
  }
  if (!m || !m.photos || !m.photos[idx]) return;                     // 数据没了就不弹
  openModal(escapeHtml(m.name) + ' · 实物照片 ' + (idx + 1) + ' / ' + m.photos.length,
    '<img src="' + m.photos[idx] + '" style="width:100%;border-radius:10px" />',
    '<button class="btn" onclick="closeModal()">关闭</button>');
}

/* 删除物料（进回收站，可在数据管理页恢复） */
async function deleteMaterial(id) {
  if (!Auth.can('manage')) { toast('没有权限', 'warn'); return; }      // 权限
  var m = null;                                                        // 目标
  for (var i = 0; i < State.materials.length; i++) {                   // 查找
    if (State.materials[i].id === id) { m = State.materials[i]; break; }
  }
  if (!m) return;                                                       // 不存在
  var ok = await confirmBox('确定删除「' + m.name + '」吗？\n删除后进入回收站，出入库历史记录仍保留，可在"数据管理"页恢复。');  // 确认
  if (!ok) return;                                                      // 取消
  m.deleted = true;                                                     // 软删除标记
  m.deletedBy = (Auth.user || {}).username || '';                               // 记删除人（回收站恢复按操作人）
  m.updatedAt = Date.now();                                             // 更新时间
  delete m._search;                                                     // 清索引
  await DB.put('materials', m);                                        // 写库
  await Log.add('删除物料', m.name + '（移入回收站）');                  // 日志
  await State.refreshMaterials();                                       // 刷新
  toast('已移入回收站', 'ok');                                           // 提示
  PageCache = {};                                                       // 数据已变：作废所有页面缓存
  gotoPage('materials', true);                                          // 回列表（强制重渲染）
}

/* ==================== 6. 出入库登记页 ==================== */

/* 已选物料（表单用） */
var ioPicked = null;

async function pageStockIO() {
  var records = await State.loadRecords();                              // 全部记录
  var recent = records.slice().sort(function (a, b) { return b.time - a.time; }).slice(0, 15);  // 最新 15 条
  /* 历史项目列表（供下拉提示） */
  var projSet = {};                                                     // 去重集合
  for (var p = 0; p < records.length; p++) {                            // 遍历
    if (records[p].project) projSet[records[p].project] = 1;             // 收集项目名
  }
  var projOpts = '';                                                     // datalist 选项
  for (var pk in projSet) projOpts += '<option value="' + escapeHtml(pk) + '">';  // 生成

  /* 最近记录行 */
  var rows = '';                                                         // 行集合
  for (var r = 0; r < recent.length; r++) {                              // 遍历
    var rec = recent[r];                                                 // 当前记录
    var tp = recTypeView(rec);                                           // 类型（新增物料的锚点显示为"新增物料"）
    rows += '<tr>' +
      '<td style="white-space:nowrap">' + fmtDateShort(rec.time) + '</td>' +
      '<td><span class="t-link" onclick="gotoMaterial(\'' + rec.materialId + '\')">' + escapeHtml(rec.materialName) + '</span></td>' +
      '<td><span class="badge ' + tp.badge + '">' + tp.label + '</span></td>' +
      '<td class="num">' + (rec.type === 'adjust' && !isNewAnchor(rec) ? '→ ' + rec.qty : (tp.sign > 0 ? '+' : '−') + rec.qty) + '</td>' +
      '<td style="white-space:nowrap">' + escapeHtml(rec.operator) + '</td>' +
      '<td style="font-size:12.5px">' + escapeHtml(rec.project || '-') + '</td>' +
      '<td><button class="btn btn-sm btn-outline" onclick="repeatRecord(\'' + rec.id + '\')" title="按这条记录快速再登记一次">再来一笔</button></td>' +
      '</tr>';
  }
  if (recent.length === 0) rows = '<tr><td colspan="7"><div class="empty">暂无记录，先在上方登记第一笔吧</div></td></tr>';  // 空状态

  /* 左侧表单（类型单选用胶囊按钮） */
  $('#page').innerHTML =
    '<div class="page-head"><div><div class="page-title">出入库登记</div><div class="page-desc">只有 入库 / 出库 / 库存调整 三种操作，领用、消耗、报废统一记"出库"，全部记录在案</div></div></div>' +
    /* 上：登记表单（通栏卡片，内容限宽，避免左右布局下方留白） */
    '<div class="card">' +
      '<div class="card-title">' + ICONS.swap + '登记一笔</div>' +
      '<div style="max-width:720px">' +
      '<div class="form-item"><label>选择物料 <span class="req">*</span></label>' +
        '<div class="sug-wrap">' +
          '<input class="input" id="io-search" placeholder="输入名称 / 拼音 / 型号搜索物料…" autocomplete="off" oninput="ioPickerSearch(this.value)" onfocus="ioPickerSearch(this.value)" />' +
          '<div id="io-sug"></div>' +
        '</div>' +
        '<div id="io-picked" style="margin-top:8px"></div>' +
      '</div>' +
      '<div class="form-item"><label>操作类型</label><div class="radio-group" id="io-types">' +
        '<span class="radio-chip" data-t="in" onclick="ioTypePick(this)">＋入库</span>' +
        '<span class="radio-chip" data-t="out" onclick="ioTypePick(this)">−出库</span>' +
        '<span class="radio-chip" data-t="adjust" onclick="ioTypePick(this)">✎库存调整</span>' +
      '</div><div class="form-hint" id="io-type-hint"></div></div>' +
      '<div class="form-row">' +
        '<div class="form-item"><label id="io-qty-label">数量</label><input class="input" id="io-qty" type="number" min="1" step="1" value="1" /></div>' +
        /* 单价输入涉及钱：普通成员不显示（提交时自动按参考价折算），管理员可自行填写 */
        (isAdminNow() ? '<div class="form-item"><label id="io-price-label">实际单价（元）</label><input class="input" id="io-price" type="number" min="0" step="0.01" placeholder="留空按物料参考价" /></div>' : '<input type="hidden" id="io-price" value="" />') +
      '</div>' +
      '<div class="form-item"><label>关联项目（报账统计用）</label>' +
        '<input class="input" id="io-project" list="io-proj-list" placeholder="如：2026 循迹小车培训（可输入新项目）" />' +
        '<datalist id="io-proj-list">' + projOpts + '</datalist>' +
      '</div>' +
      '<div class="form-item"><label>备注</label><input class="input" id="io-remark" maxlength="100" placeholder="选填：用途 / 采购单号 / 用在哪个作品上…" /></div>' +
      '<button class="btn btn-primary btn-lg btn-block" onclick="submitStockForm()">提交登记</button>' +
      '</div>' +
    '</div>' +
    /* 下：最近记录（通栏） */
    '<div class="card">' +
      '<div class="card-title">最近 15 笔记录<span class="more"><a onclick="gotoPage(\'history\')" style="cursor:pointer">历史追溯 →</a></span></div>' +
      '<div class="table-wrap"><table class="tbl">' +
        '<thead><tr><th>日期</th><th>物料</th><th>类型</th><th>数量</th><th>操作人</th><th>项目</th><th></th></tr></thead>' +
        '<tbody>' + rows + '</tbody>' +
      '</table></div>' +
    '</div>';

  ioPicked = null;                                                        // 清空已选
  ioTypePick($('#io-types').children[0]);                                 // 默认选中"采购入库"
}

/* 类型胶囊选中处理 */
function ioTypePick(el) {
  var chips = $('#io-types').children;                                    // 所有类型胶囊
  for (var i = 0; i < chips.length; i++) chips[i].classList.remove('on'); // 先全部取消
  el.classList.add('on');                                                 // 选中当前
  var t = el.getAttribute('data-t');                                      // 当前类型值
  var hints = {                                                           // 每种类型的提示语
    'in': '库存 +：采购到货 / 归还 / 收到捐赠都记这一种，可填实际单价用于经费统计',
    'out': '库存 −：领用、消耗、报废统一记出库，按单价折算成本',
    'adjust': '把库存直接改为输入值（盘点纠错用，数量填盘点后的实际库存）'
  };
  $('#io-type-hint').textContent = hints[t] || '';                        // 显示提示
  $('#io-qty-label').textContent = (t === 'adjust') ? '调整后的库存' : '数量';  // 数量标签切换
  var priceLabel = $('#io-price-label');                                     // 单价标签（成员视图没有这个元素）
  if (priceLabel) priceLabel.textContent = (t === 'in') ? '实际单价（元）' : '单价（默认按参考价折算）';  // 存在才更新，避免成员视图报错
  if (t === 'adjust') { $('#io-qty').min = 0; $('#io-qty-label').textContent = '调整后的库存值'; }  // 调整允许 0
  else { $('#io-qty').min = 1; }
}

/* 物料选择器：输入时显示搜索建议 */
function ioPickerSearch(val) {
  var box = $('#io-sug');                                                 // 建议容器
  if (!box) return;                                                       // 页面不存在
  if (!val || !val.trim()) { box.innerHTML = ''; return; }                // 空输入清空建议
  var list = Search.query(val).slice(0, 8);                               // 搜索前 8 条
  if (list.length === 0) {                                                // 没结果
    box.innerHTML = '<div class="sug-list"><div class="sug-item" style="color:var(--text-sub)">没找到物料，试试拼音或型号</div></div>';
    return;                                                                // 结束
  }
  var html = '<div class="sug-list">';                                    // 建议列表
  for (var i = 0; i < list.length; i++) {                                 // 逐条
    var m = list[i];                                                       // 物料
    html += '<div class="sug-item" onclick="ioPickerPick(\'' + m.id + '\')">' +
      '<div style="flex:1"><div class="s-name">' + escapeHtml(m.name) + '</div><div class="s-sub">' + escapeHtml(m.model || m.code) + ' · 库存 ' + m.stock + '</div></div>' +
      locBadge(m.loc, m.locNo, !canSeeLoc(m.id)) +
      '</div>';
  }
  box.innerHTML = html + '</div>';                                         // 输出
}

/* 选中某个物料 */
function ioPickerPick(id) {
  for (var i = 0; i < State.materials.length; i++) {                        // 查找
    if (State.materials[i].id === id) {                                    // 命中
      ioPicked = State.materials[i];                                       // 记住选择
      break;                                                               // 停止
    }
  }
  if (!ioPicked) return;                                                   // 没找到
  $('#io-sug').innerHTML = '';                                             // 关掉建议
  $('#io-search').value = ioPicked.name;                                   // 输入框显示名称
  /* 已选物料信息卡 */
  $('#io-picked').innerHTML = '<div style="display:flex;align-items:center;gap:10px;background:var(--primary-light);border-radius:10px;padding:10px 14px">' +
    '<div style="flex:1"><b>' + escapeHtml(ioPicked.name) + '</b><div style="font-size:12px;color:var(--text-sub)">' + escapeHtml(ioPicked.model || '') + ' · 当前库存 <b>' + ioPicked.stock + '</b> ' + escapeHtml(ioPicked.unit || '') + ' · ' + locBadge(ioPicked.loc, ioPicked.locNo, !canSeeLoc(ioPicked.id)) + '</div></div>' +
    '<button class="btn btn-sm btn-outline" onclick="ioClearPick()">换一个</button>' +
    '</div>';
}

/* 清除已选物料 */
function ioClearPick() {
  ioPicked = null;                                                          // 清空
  $('#io-picked').innerHTML = '';                                            // 清信息卡
  $('#io-search').value = '';                                                // 清输入
  $('#io-search').focus();                                                   // 聚焦输入
}

/* 提交出入库表单 */
async function submitStockForm() {
  if (!ioPicked) { toast('请先选择物料', 'err'); return; }                   // 未选物料
  var typeEl = $('#io-types .radio-chip.on');                                 // 当前选中的类型胶囊
  if (!typeEl) { toast('请选择操作类型', 'err'); return; }                     // 未选类型
  var type = typeEl.getAttribute('data-t');                                    // 类型值
  var qty = parseInt($('#io-qty').value, 10);                                   // 数量
  if (isNaN(qty) || qty < 0) { toast('数量不合法', 'err'); return; }            // 校验
  if (type !== 'adjust' && qty <= 0) { toast('数量必须大于 0', 'err'); return; }  // 非调整必须>0
  var priceInput = $('#io-price').value;                                        // 单价输入
  var price = priceInput === '' ? ioPicked.price : (parseFloat(priceInput) || 0);  // 留空用参考价
  await applyStockRecord(ioPicked.id, type, qty, {                              // 调用核心逻辑
    price: price,                                                               // 单价
    project: $('#io-project').value.trim(),                                     // 项目
    remark: $('#io-remark').value.trim()                                       // 备注
  });
  pageStockIO();                                                                // 刷新本页
}

/* ==================== 7. 出入库核心逻辑（全站共用） ==================== */
/**
 * 所有页面的出入库都走这里：
 * 1. 校验库存是否足够  2. 更新物料库存  3. 写入记录（含操作前后库存）  4. 记日志
 */
async function applyStockRecord(materialId, type, qty, opts) {
  opts = opts || {};                                                            // 可选项
  var m = null;                                                                  // 目标物料
  for (var i = 0; i < State.materials.length; i++) {                             // 查找
    if (State.materials[i].id === materialId) { m = State.materials[i]; break; } // 命中
  }
  if (!m) { toast('物料不存在', 'err'); return false; }                          // 没找到
  var tp = RECORD_TYPES[type];                                                    // 类型信息
  if (!tp) { toast('未知的操作类型', 'err'); return false; }                      // 类型非法
  var before = m.stock;                                                           // 操作前库存
  var after;                                                                       // 操作后库存
  if (tp.sign === 1) {                                                             // 入库类 +
    after = before + qty;
  } else if (tp.sign === -1) {                                                     // 出库类 −
    if (qty > before) {                                                            // 库存不足
      toast('「' + m.name + '」库存不足：当前 ' + before + ' ' + (m.unit || '') + '，本次需要 ' + qty, 'err');  // 报错
      return false;                                                                 // 中止
    }
    after = before - qty;
  } else {                                                                         // 调整：直接设置
    after = qty;
  }
  /* 更新库存 */
  m.stock = after;                                                                   // 写新库存
  m.updatedAt = Date.now();                                                          // 更新时间
  delete m._search;                                                                   // 清索引
  await DB.put('materials', m);                                                      // 写库
  /* 写入记录 */
  var price = (opts.price !== undefined) ? opts.price : (m.price || 0);               // 本笔单价
  await DB.put('records', {
    id: uid('rec'),                                                                   // 记录编号
    materialId: m.id,                                                                  // 物料 id
    materialName: m.name,                                                             // 冗余物料名（物料删除后仍可查）
    unit: m.unit || '',                                                               // 单位
    type: type,                                                                        // 类型
    qty: qty,                                                                          // 数量
    price: price,                                                                      // 单价
    operator: Auth.user ? Auth.user.username : '未知',                                  // 操作人
    project: opts.project || '',                                                       // 关联项目
    remark: opts.remark || '',                                                         // 备注
    before: before,                                                                    // 操作前库存
    after: after,                                                                      // 操作后库存
    time: Date.now(),                                                                  // 时间
    createdAt: Date.now(),                                                             // 创建时间（多设备同步用）
    updatedAt: Date.now()                                                              // 修改时间（多设备同步用）
  });
  await Log.add(tp.label, m.name + ' ×' + qty + '（' + before + '→' + after + '）' + (opts.project ? ' #' + opts.project : ''));  // 日志
  if (qty != 0 && !isAdminNow()) { try { var _u = Auth.user.username; localStorage.setItem('locUnlock_' + _u + '_' + materialId, String(Date.now())); } catch (e) {} }  // 只记录当前物料的独立解锁时间
  if (_locTipArmed && !isAdminNow() && canSeeLoc(m.id) && (m.loc || m.locNo)) showLocTip(m, tp.label);  // 仅图片识别流程：解锁后醒目提示本物料位置
  await State.refreshMaterials();                                                      // 刷新缓存
  toast(tp.label + '成功：' + m.name + ' 库存 ' + before + ' → ' + after, 'ok');         // 提示
  if (tp.sign === -1) autoTuneMinStock(materialId);                                     // 出库后：按用量自动微调警戒线（内部有 7 天节流，静默执行）
  return true;                                                                          // 成功
}

/* ==================== 8. 快捷出入库弹窗 ==================== */
/* 列表/详情页的"入 / 出"按钮打开的小弹窗 */

var quickPicked = null;                                                                  // 弹窗中选中的物料

/* 详情页"返回"按钮文字：按来源页显示（其余情况显示"返回"） */
function detailBackLabel() {
  if (LastFrom === 'stats') return '返回统计报表';
  if (LastFrom === 'history') return '返回历史追溯';
  if (LastFrom === 'alerts') return '返回库存预警';
  if (LastFrom === 'stockio') return '返回出入库登记';
  if (LastFrom === 'dashboard') return '返回仪表盘';
  return '返回';
}

var _locTipArmed = false;                                                                       // 本次出入库是否来自图片识别流程（仅此时弹位置提示）
function openStockIOModal(materialId, defaultType) {
  var m = null;                                                                          // 目标
  for (var i = 0; i < State.materials.length; i++) {                                    // 查找
    if (State.materials[i].id === materialId) { m = State.materials[i]; break; }         // 命中
  }
  if (!m) { toast('物料不存在', 'err'); return; }                                         // 没有
  quickPicked = m;                                                                       // 记住
  /* 识别流程（查同款出库/入库）里打开出入库弹窗：先把识别弹窗快照存起来，提交/取消后返回识别结果 */
  if (PRState && (PRState.view === 'in' || PRState.view === 'out') && !PRState.savedRecogHtml) {
    var prM0 = $('#modal-mask');
    if (prM0) PRState.savedRecogHtml = prM0.outerHTML;                                    // 存快照（openModal 会替换掉识别弹窗）
  }
  _locTipArmed = !!(PRState && (PRState.view === 'in' || PRState.view === 'out'));          // 本次出入库来自图片识别才弹位置提示
  var typeChips = '';                                                                    // 类型胶囊组
  for (var key in RECORD_TYPES) {                                                        // 遍历类型
    var tp = RECORD_TYPES[key];                                                           // 类型信息
    typeChips += '<span class="radio-chip' + (key === defaultType ? ' on' : '') + '" data-t="' + key + '" onclick="qTypePick(this)">' + (tp.sign === 1 ? '＋' : tp.sign === -1 ? '−' : '✎') + tp.label + '</span>';  // 生成
  }
  openModal(escapeHtml(m.name) + ' · 当前库存 ' + m.stock + (m.unit ? ' ' + m.unit : ''), '' +
    '<div class="form-item"><label>操作类型</label><div class="radio-group" id="q-types">' + typeChips + '</div></div>' +
    '<div class="form-row">' +
      '<div class="form-item"><label id="q-qty-label">数量</label><input class="input" id="q-qty" type="number" min="1" step="1" value="1" /></div>' +
      /* 单价涉及钱：成员的弹窗里隐藏，提交时自动按参考价折算 */
      '<div class="form-item"><label>单价（元）</label>' + (isAdminNow()
        ? '<input class="input" id="q-price" type="number" min="0" step="0.01" value="' + (m.price || 0) + '" />'
        : '<input class="input" id="q-price" type="number" min="0" step="0.01" value="' + (m.price || 0) + '" readonly style="background:var(--bg-soft);cursor:not-allowed" />') + '</div>' +
    '</div>' +
    '<div class="form-item"><label>关联项目</label><input class="input" id="q-project" placeholder="选填：报账统计用" /></div>' +
    '<div class="form-item"><label>备注</label><input class="input" id="q-remark" maxlength="100" placeholder="选填" /></div>',
    '<button class="btn" onclick="qCloseBack()">取消</button>' +
    '<button class="btn ' + (isInType(defaultType) ? 'btn-success' : 'btn-blue') + '" id="q-submit-btn" onclick="submitQuickIO()">确认登记</button>');
}

/* 弹窗内切换类型 */
function qTypePick(el) {
  var chips = $('#q-types').children;                                                     // 全部胶囊
  for (var i = 0; i < chips.length; i++) chips[i].classList.remove('on');                // 取消所有
  el.classList.add('on');                                                                 // 选中
  var t = el.getAttribute('data-t');                                                       // 类型
  $('#q-qty-label').textContent = (t === 'adjust') ? '调整后的库存' : '数量';               // 标签
  $('#q-qty').min = (t === 'adjust') ? 0 : 1;                                              // 调整允许 0
  var sb = $('#q-submit-btn');                                                              // 确认按钮跟随类型变色（入绿/出蓝）
  if (sb) sb.className = 'btn ' + (isInType(t) ? 'btn-success' : (isOutType(t) ? 'btn-blue' : 'btn-primary'));
}

/* 出入库弹窗"取消"：关弹窗后，识别流程把识别弹窗恢复回来 */
function qCloseBack() {
  _locTipArmed = false;
  closeModal();
  restoreRecogModal();
}

/* 识别流程：把保存的识别弹窗快照重新插回（识别结果原样还在） */
function restoreRecogModal() {
  if (!PRState || !PRState.savedRecogHtml) return;
  var h = PRState.savedRecogHtml;
  PRState.savedRecogHtml = '';
  document.body.insertAdjacentHTML('beforeend', h);
  var masks = document.querySelectorAll('.modal-mask');
  var m2 = masks.length ? masks[masks.length - 1] : null;
  if (m2) bindMaskClose(m2);                                       // 点空白关闭（带防拖选误关，与 openModal 同一套逻辑）
}

/* 弹窗提交 */
async function submitQuickIO() {
  var el = $('#q-types .radio-chip.on');                                                    // 选中类型
  if (!el) { toast('请选择类型', 'err'); return; }                                          // 没选
  var type = el.getAttribute('data-t');                                                      // 类型值
  var qty = parseInt($('#q-qty').value, 10);                                                  // 数量
  if (isNaN(qty) || qty < 0 || (type !== 'adjust' && qty <= 0)) { toast('数量不合法', 'err'); return; }  // 校验
  var ok = await applyStockRecord(quickPicked.id, type, qty, {                              // 核心逻辑
    price: ($('#q-price').value === '') ? quickPicked.price : (parseFloat($('#q-price').value) || 0),  // 成员视图留空时自动按参考价
    project: $('#q-project').value.trim(),
    remark: $('#q-remark').value.trim()
  });
  _locTipArmed = false;                                                                       // 出入库已处理，解除图片识别标记（避免后续误弹）
  if (ok) {                                                                                  // 成功
    var _sy = window.scrollY || document.documentElement.scrollTop || 0;                      // 记住滚动位置，刷新后恢复（避免跳回顶部）
    /* 识别入库钩子：识别照片补进该物料档案——已满 3 张就不存，不足 3 张就存（去重，不重复写入） */
    if (PRState && PRState.inWithPhoto && PRState.inWithPhoto.id === quickPicked.id) {
      var ph = (quickPicked.photos || []).slice();
      var dv = PRState.inWithPhoto.dataUrl;
      if (dv && ph.indexOf(dv) < 0 && ph.length < 3) {
        ph.push(dv);
        quickPicked.photos = ph;
        quickPicked.updatedAt = Date.now();
        delete quickPicked._search;
        await DB.put('materials', quickPicked);
        await State.refreshMaterials();          /* 内存同步：页面/档案立即显示新照片，而不是等下次重进 */
      }
      PRState.inWithPhoto = null;
    }
    closeModal();                                                                             // 关弹窗
    refreshCurrentPage();                                                                     // 刷新当前页（列表/详情/仪表盘都支持）
    if (PRState && PRState.savedRecogHtml) { PRState.savedRecogHtml = ''; prOpenRecogModal(); }  // 识别流程：重渲染识别弹窗（库存/位置即时更新，不再恢复旧快照）
    else { restoreRecogModal(); }                                                              // 非识别流程：恢复弹窗
    window.scrollTo(0, _sy);                                                                   // 恢复出入库前的滚动位置
  }
}

/* "再来一笔"：按历史记录快速预填 */
async function repeatRecord(recId) {
  var records = await State.loadRecords();                                                    // 全部记录
  var rec = null;                                                                              // 目标
  for (var i = 0; i < records.length; i++) {                                                  // 查找
    if (records[i].id === recId) { rec = records[i]; break; }                                   // 命中
  }
  if (!rec) return;                                                                            // 没有
  var mat = null;                                                                              // 对应物料
  for (var j = 0; j < State.materials.length; j++) {                                           // 查找物料
    if (State.materials[j].id === rec.materialId) { mat = State.materials[j]; break; }         // 命中
  }
  if (!mat) { toast('该物料已删除，无法重复登记', 'warn'); return; }                              // 物料没了
  openStockIOModal(mat.id, rec.type);                                                          // 打开弹窗（带上次类型）
  /* 预填上次的数量 / 项目 / 备注 */
  setTimeout(function () {                                                                      // 等弹窗渲染完
    var q = $('#q-qty'), p = $('#q-project'), r = $('#q-remark');                               // 三个输入框
    if (q) q.value = rec.qty;                                                                   // 数量
    if (p) p.value = rec.project || '';                                                         // 项目
    if (r) r.value = rec.remark || '';                                                          // 备注
  }, 60);                                                                                       // 60ms 足够
}

/* ==================== 9. 库存预警页 ==================== */

async function pageAlerts() {
  var alerts = State.alertList();                                                              // 预警列表
  var dangerCount = 0;                                                                          // 告急数
  for (var i = 0; i < alerts.length; i++) { if (alerts[i].level === 'danger') dangerCount++; } // 统计
  var rows = '';                                                                                 // 表格行
  for (var a = 0; a < alerts.length; a++) {                                                      // 遍历
    var al = alerts[a];                                                                           // 当前
    var m = al.m;                                                                                  // 物料
    rows += '<tr>' +
      '<td><span class="t-link" onclick="gotoMaterial(\'' + m.id + '\')">' + escapeHtml(m.name) + '</span><div style="font-size:12px;color:var(--text-sub)">' + escapeHtml(m.code) + '</div></td>' +
      '<td style="white-space:nowrap">' + escapeHtml(m.cat) + '</td>' +
      '<td><span class="badge ' + (al.level === 'danger' ? 'badge-red' : 'badge-yellow') + '">' + (al.level === 'danger' ? '告急' : '偏低') + '</span></td>' +
      '<td class="num"><b style="color:' + (al.level === 'danger' ? 'var(--danger)' : 'var(--warning)') + '">' + m.stock + '</b> ' + escapeHtml(m.unit || '') + '</td>' +
      '<td class="num">' + m.minStock + '</td>' +
      /* 参考单价涉及钱：仅管理员可见 */
      '<td class="num">' + fmtMoney(m.price) + '</td>' +
      '<td style="white-space:nowrap">' + locBadge(m.loc, m.locNo, !canSeeLoc(m.id)) + '</td>' +
      '<td style="white-space:nowrap">' +
        '<button class="btn btn-sm btn-success" onclick="openStockIOModal(\'' + m.id + '\',\'in\')">补货入库</button> ' +
        (isAdminNow() ? '<button class="btn btn-sm btn-outline" onclick="openEditMinModal(\'' + m.id + '\')">调警戒线</button>' : '') +
      '</td>' +
      '</tr>';
  }
  if (alerts.length === 0) rows = '<tr><td colspan="8"><div class="empty"><div class="e-ico">' + ICONS.check + '</div>所有库存都在安全线以上</div></td></tr>';

  $('#page').innerHTML =
    '<div class="page-head">' +
      '<div><div class="page-title">库存预警</div><div class="page-desc">低于警戒线自动标红，方便及时补货</div></div>' +
      '<div style="display:flex;gap:8px">' +
        /* 补货清单带单价与预估金额，涉及钱：仅管理员显示该按钮 */
        (isAdminNow() ? '<button class="btn btn-outline" onclick="exportRestockList()">📋 导出补货清单</button>' : '') +
      '</div>' +
    '</div>' +
    '<div class="stat-grid">' +
      '<div class="stat-card"><div class="stat-ico" style="background:rgba(220,38,38,.1);color:var(--danger)">' + ICONS.alert + '</div><div><div class="s-val">' + dangerCount + '</div><div class="s-label">库存告急（≤警戒线）</div></div></div>' +
      '<div class="stat-card"><div class="stat-ico" style="background:rgba(245,158,11,.12);color:var(--warning)">' + ICONS.bell + '</div><div><div class="s-val">' + (alerts.length - dangerCount) + '</div><div class="s-label">库存偏低（≤1.5倍警戒线）</div></div></div>' +
    '</div>' +
    '<div class="card">' +
      '<div class="table-wrap"><table class="tbl">' +
        '<thead><tr><th>物料</th><th>类别</th><th>状态</th><th>当前库存</th><th>警戒线</th><th>参考单价</th><th>位置</th><th>操作</th></tr></thead>' +
        '<tbody>' + rows + '</tbody>' +
      '</table></div>' +
    '</div>';
}

/* 快速修改警戒线弹窗（仅管理员可打开） */
function openEditMinModal(id) {
  if (!Auth.user || Auth.user.role !== 'admin') { toast('只有管理员可以修改警戒线', 'err'); return; }  // 权限：仅管理员
  var m = null;                                                                                  // 目标
  for (var i = 0; i < State.materials.length; i++) {                                              // 查找
    if (State.materials[i].id === id) { m = State.materials[i]; break; }                          // 命中
  }
  if (!m) return;                                                                                  // 没有
  openModal('修改警戒线：' + escapeHtml(m.name), '' +
    '<div class="form-item"><label>警戒线数量（当前库存 ' + m.stock + ' ' + escapeHtml(m.unit || '') + '）</label>' +
    '<input class="input" id="em-val" type="number" min="0" step="1" value="' + (m.minStock || 0) + '" /></div>' +
    '<div class="form-hint">设为 0 表示不预警</div>',
    '<button class="btn" onclick="closeModal()">取消</button>' +
    '<button class="btn btn-primary" onclick="saveMinStock(\'' + m.id + '\')">保存</button>');
}

/* 保存警戒线（仅管理员可操作） */
async function saveMinStock(id) {
  if (!Auth.user || Auth.user.role !== 'admin') { toast('只有管理员可以修改警戒线', 'err'); return; }  // 权限：仅管理员
  var v = parseInt($('#em-val').value, 10);                                                        // 新值
  if (isNaN(v) || v < 0) { toast('请输入 ≥ 0 的整数', 'err'); return; }                               // 校验
  for (var i = 0; i < State.materials.length; i++) {                                                 // 查找
    if (State.materials[i].id === id) {                                                              // 命中
      var m = State.materials[i];                                                                    // 物料
      m.minStock = v;                                                                                 // 改值
      m.updatedAt = Date.now();                                                                       // 时间
      delete m._search;                                                                                // 清索引
      await DB.put('materials', m);                                                                   // 写库
      await Log.add('修改警戒线', m.name + ' 警戒线改为 ' + v);                                        // 日志
      await State.refreshMaterials();                                                                 // 刷新
      closeModal();                                                                                    // 关弹窗
      toast('警戒线已更新', 'ok');                                                                       // 提示
      refreshCurrentPage();                                                                            // 刷新页面
      return;                                                                                          // 结束
    }
  }
}

/* ==================== 9.5 警戒线自动微调 ==================== */

/* 同一物料两次自动微调的最小间隔（7 天），避免警戒线频繁跳动 */
var MIN_TUNE_GAP = 7 * 86400000;

/* 根据近 90 天的实际出库用量，自动微调某个物料的警戒线（出库登记成功后触发，静默执行）
   推荐值 ≈ 平均每月消耗 × 1.5（约一个半月的用量）；近 90 天没有消耗就不动它 */
async function autoTuneMinStock(mid) {
  try {
    var m = null;                                                                                      // 目标物料
    for (var i = 0; i < State.materials.length; i++) {                                                 // 从缓存查找
      if (State.materials[i].id === mid) { m = State.materials[i]; break; }                            // 命中
    }
    if (!m) return;                                                                                    // 物料不存在
    var last = parseInt(localStorage.getItem('minTune_' + mid) || '0', 10);                            // 上次自动微调时间
    if (Date.now() - last < MIN_TUNE_GAP) return;                                                      // 7 天内调过：先不动
    var records = await State.loadRecords();                                                           // 全部出入库记录
    var day90 = Date.now() - 90 * 86400000;                                                            // 90 天前的时间戳
    var used = 0;                                                                                      // 近 90 天出库总量
    for (var r = 0; r < records.length; r++) {                                                         // 遍历统计
      var rc = records[r];                                                                             // 当前记录
      if (rc.revoked || rc.deleted) continue;                                                          // 已撤回 / 已删除的不算
      if (rc.materialId === mid && rc.time >= day90 && isOutType(rc.type)) used += rc.qty;             // 累加出库量（新旧类型都算）
    }
    if (used === 0) return;                                                                            // 近 90 天没消耗：没有依据，保持现状
    var monthAvg = used / 3;                                                                           // 平均每月消耗量
    var recMin = Math.max(1, Math.min(Math.ceil(monthAvg * 1.5), 999));                                 // 推荐警戒线 ≈ 45 天用量，限制在 1~999
    var cur = m.minStock || 0;                                                                         // 当前警戒线
    if (Math.abs(recMin - cur) < 2) return;                                                            // 和现值差距太小，不值得折腾
    if (cur > 0 && recMin > cur * 3) return;                                                           // 跳变超过 3 倍（可能是囤货等异常数据），不采信
    if (recMin < cur && recMin < cur / 3) recMin = Math.ceil(cur / 2);                                  // 下调一次最多砍一半，循序渐进
    m.minStock = recMin;                                                                               // 应用新值
    m.updatedAt = Date.now();                                                                          // 更新时间
    delete m._search;                                                                                  // 清搜索索引
    await DB.put('materials', m);                                                                      // 写库
    await Log.add('自动调整警戒线', m.name + ' 警戒线 ' + cur + ' → ' + recMin + '（按近90天用量自动微调）');  // 日志留痕，管理员可查
    await State.refreshMaterials();                                                                    // 刷新缓存
    localStorage.setItem('minTune_' + mid, String(Date.now()));                                        // 记录本次时间（节流用）
  } catch (err) { /* 静默失败：自动微调不允许影响正常的出入库主流程 */ }
}

/* 导出补货清单为 CSV（发给采购的同学，Excel/WPS 可直接打开） */
async function exportRestockList() {
  var alerts = State.alertList();                                                                      // 预警清单
  if (alerts.length === 0) { toast('库存都充足，无需补货', 'ok'); return; }                                // 空清单
  var rows = [['物料名称', '型号/规格', '现有库存', '库存预警线', '建议补货', '单位', '单价(元)', '预估金额(元)']];  // 表头
  var total = 0;                                                                                        // 预估总额
  for (var i = 0; i < alerts.length; i++) {                                                              // 逐条
    var m = alerts[i].m;                                                                                   // 物料
    var suggest = Math.max(m.minStock * 2 - m.stock, 1);                                                    // 建议补货量（补到警戒线两倍）
    var cost = suggest * (m.price || 0);                                                                     // 单行预估
    total += cost;                                                                                           // 累计
    rows.push([m.name, m.model || '', m.stock, m.minStock || 0, suggest, m.unit || '', m.price || 0, cost.toFixed(2)]);  // 行
  }
  rows.push(['', '', '', '', '', '', '预估总额', total.toFixed(2)]);                                        // 合计行
  var csv = rows.map(function (r) { return r.map(function (v) { var t = String(v); return '"' + t.replace(/"/g, '""') + '"'; }).join(','); }).join('\r\n');  // CSV（含引号转义）
  var blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });                            // 加 BOM 防止 Excel 中文乱码
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = '补货清单-' + new Date().toISOString().slice(0, 10) + '.csv';
  document.body.appendChild(a); a.click(); a.remove();
  toast('补货清单已导出（' + alerts.length + ' 种物料，约 ' + fmtMoney(total) + '）', 'ok');                 // 成功
}

/* ==================== CSV 解析公共工具（项目配料页复用） ==================== */
/* CSV 拆行（支持引号内逗号、双引号转义） */
function csvSplitLine(line) {
  var out = [], cur = '', q = false;
  for (var i = 0; i < line.length; i++) {
    var ch = line[i];
    if (ch === '"') {
      if (q && line[i + 1] === '"') { cur += '"'; i++; }
      else q = !q;
    } else if (ch === ',' && !q) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}
function csvCell(s) { return String(s || '').replace(/^"|"$/g, '').trim(); }

/* CSV 字段转义（双引号翻倍） */
function escapeCsv(s) { return String(s).replace(/"/g, '""'); }

/* ==================== AI 调用公共工具（项目配料页复用） ==================== */
/* AI 返回的关键词 与 本地缺失项关键词 做分段模糊匹配（AI 常只回简写） */
function aiKwHit(a, b) {
  var sa = String(a || '').toLowerCase(), sb = String(b || '').toLowerCase();
  if (!sa || !sb) return false;
  if (sa === sb) return true;
  var aa = sa.split('|'), ab = sb.split('|');
  for (var i = 0; i < aa.length; i++) {
    for (var j = 0; j < ab.length; j++) {
      if (!aa[i] || !ab[j]) continue;
      if (aa[i] === ab[j]) return true;
      if (aa[i].length >= 3 && ab[j].length >= 3 && (aa[i].indexOf(ab[j]) >= 0 || ab[j].indexOf(aa[i]) >= 0)) return true;
    }
  }
  return false;
}


/* 带 429 限流退避重试的 AI 调用（最多重试 2 次，等待 6s/12s） */
function aiCallRetry(messages, cfg) {
  var n = 0;   /* 429 限流重试次数 */
  var t = 0;   /* 超时重试次数 */
  function once() {
    return callLLM(messages, cfg).catch(function (err) {
      var m = String(err.message || '');
      if (/429/.test(m) && n < 3) {
        n++;
        return new Promise(function (res) { setTimeout(function () { res(once()); }, 10000 * n); });
      }
      if (/超时/.test(m) && t < 1) {
        t++;
        return new Promise(function (res) { setTimeout(function () { res(once()); }, 5000); });
      }
      throw err;
    });
  }
  return once();
}
/* ==================== 全局拖拽上传（按页面 / 弹窗分流，只在各自的接收点生效） ==================== */
(function () {
  var zone = document.createElement('div');
  zone.id = 'drop-zone';
  zone.innerHTML = '<span>' + (typeof ICONS !== 'undefined' && ICONS.upload ? ICONS.upload : '') + ' 松开鼠标，导入文件</span>';
  zone.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;display:none;z-index:9999;' +
    'align-items:center;justify-content:center;font-size:20px;letter-spacing:1px;color:var(--primary);' +
    'background:rgba(79,70,229,.10);border:3px dashed var(--primary);pointer-events:none;';
  zone.style.display = 'none';
  document.body.appendChild(zone);
  var hide = function () { zone.style.display = 'none'; };
  window.__hideDropZone = hide;                              /* 暴露给弹窗内的 drop 处理调用，防止遮罩卡住 */
  var isFileDrag = function (e) {
    if (!e.dataTransfer) return false;
    var t = e.dataTransfer.types || [];
    for (var i = 0; i < t.length; i++) { if (String(t[i]).toLowerCase() === 'files') return true; }
    return false;
  };
  /* 取当前页面名（与路由解析一致）：'#/pmix' → 'pmix' */
  var curPageKey = function () {
    return String(location.hash || '').replace(/^#\//, '').split('/')[0];
  };
  /* 当前页面 / 弹窗是否存在拖拽接收点：有接收点才显示遮罩，避免在没有接收点的页面误导用户 */
  var hasDropTarget = function () {
    return !!(curPageKey() === 'pmix' || $('#pr-pick-box') || $('#mf-photos') || $('#import-file') || $('#restore-file'));
  };
  document.addEventListener('dragover', function (e) {
    if (!isFileDrag(e)) return;                                                                    /* 不是拖文件：不管 */
    e.preventDefault();                                                                            /* 阻止浏览器直接打开被拖入的文件 */
    if (!hasDropTarget()) { hide(); return; }                                                       /* 当前页面没有接收点：不显示遮罩 */
    zone.style.left = document.body.classList.contains('sb-collapsed') ? '0' : 'var(--sidebar-w)'; /* 收起：全屏宽；展开：侧栏右侧主区宽 */
    zone.style.display = 'flex';
  });
  document.addEventListener('dragleave', function (e) {
    if (!e.relatedTarget) hide();
  });
  document.addEventListener('drop', function (e) {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    hide();
    var f = e.dataTransfer.files[0];
    if (!f) return;
    var n = f.name.toLowerCase();
    var isImg = !!(f.type && f.type.indexOf('image') === 0);
    if ($('#pr-pick-box') && isImg) {                    /* 图片识别弹窗开着：图片进选图框 */
      prPickFromFile(f, 'pick');
      return;
    }
    if ($('#mf-photos') && isImg) {                      /* 物料表单开着：图片进实物照片 */
      mfPhotoAddFile(f);
      return;
    }
    if ($('#import-file') && /\.(csv|txt)$/.test(n)) {   /* 数据管理页：物料 CSV 导入 */
      importMaterialsCSV(f);
      return;
    }
    if ($('#restore-file') && /\.json$/.test(n)) {       /* 数据管理页：备份 JSON 恢复 */
      importFullBackup(f);
      return;
    }
    if (curPageKey() === 'pmix' && /\.(xlsx|xls|csv|txt)$/.test(n)) {   /* 项目配料页：走“导入嘉立创 BOM”按钮同一套逻辑 */
      pmxImportBom(f);
      return;
    }
    /* 落在没有对应接收点的页面：明确提示该去哪个页面拖 */
    if (isImg) toast('请在图片识别弹窗或物料表单里拖入图片', 'warn');
    else toast('当前页面不支持拖入该文件：BOM 请在“项目配料”页拖入，物料 CSV / 备份 JSON 请在“数据管理”页拖入', 'warn');
  });
})();


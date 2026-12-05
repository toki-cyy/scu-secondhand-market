var curCate = '全部';
var curKey = '';

function onSaleList() {
    return db.goods.filter(function (goods) {
        return goods.status === '在售';
    });
}

/**
 * 我自己刚发布、还在等审核的商品。
 * 单独拎出来是为了让它们能出现在首页（带「审核中」角标），
 * 否则用户发完刷新首页看不到，会以为发布失败。
 */
function myPendingList() {
    if (!App.user) return [];
    return db.goods.filter(function (goods) {
        return goods.status === '待审核' && goods.userId === App.user.id;
    });
}

function homeList() {
    return myPendingList().concat(onSaleList());
}

function drawCate() {
    var box = document.querySelector('.cate');
    var cats = ['全部'].concat(db.categories);
    var html = '';
    var all = onSaleList();
    for (var i = 0; i < cats.length; i++) {
        var categoryName = cats[i];
        var num = categoryName === '全部'
            ? all.length
            : all.filter(function (goods) { return goods.cate === categoryName; }).length;
        var cls = categoryName === curCate ? ' class="on"' : '';
        // 用 data-cate + 事件委托，不用内联 onclick：
        // 内联写法一旦某个字段含引号就会静默失效，也很难调试。
        html += '<a' + cls + ' href="javascript:;" data-cate="' + escapeHtml(categoryName) + '">' +
            escapeHtml(categoryName) + ' ' + money(num) + '</a>';
    }
    box.innerHTML = html + '<div class="clear"></div>';
}

function setCate(name) {
    curCate = name;
    drawCate();
    drawGoods();
}

function setKey() {
    var input = document.querySelector('.s-input');
    curKey = input ? input.value.trim().toLowerCase() : '';
    drawGoods();
}

/* 输入即筛：不用按回车也不用点按钮，250ms 防抖避免每次都重排 18 张卡片 */
var keyTimer = null;
function onSearchInput() {
    clearTimeout(keyTimer);
    keyTimer = setTimeout(setKey, 250);
}

function bindHomeEvents() {
    // 分类：事件委托，动态生成的 <a> 也能点
    var cateBox = document.querySelector('.cate');
    if (cateBox) {
        cateBox.addEventListener('click', function (event) {
            var link = event.target.closest ? event.target.closest('a[data-cate]') : null;
            if (!link) return;
            event.preventDefault();
            setCate(link.getAttribute('data-cate'));
        });
    }

    var input = document.querySelector('.s-input');
    var button = document.querySelector('.search .btn');
    if (input) {
        input.addEventListener('input', onSearchInput);
        input.addEventListener('keydown', function (event) {
            if (event.key === 'Enter') {
                event.preventDefault();
                clearTimeout(keyTimer);
                setKey();
            } else if (event.key === 'Escape') {
                input.value = '';
                keyTimer = null;
                setKey();
            }
        });
    }
    if (button) {
        button.addEventListener('click', function (event) {
            event.preventDefault();
            clearTimeout(keyTimer);
            setKey();
        });
    }

    // 商品卡片：点整张卡进详情页，点右下角「私信」直接开会话。
    // 用事件委托，卡片重新渲染（搜索/切分类）后依然生效。
    var list = document.querySelector('.goods-list');
    if (list) {
        list.addEventListener('click', function (event) {
            var target = event.target;

            // 空结果里的「清空条件」
            if (target.closest('.empty')) {
                if (!curKey && curCate === '全部') return;
                curKey = '';
                curCate = '全部';
                if (input) input.value = '';
                drawCate();
                drawGoods();
                return;
            }

            // 卡片上的语音播放条不触发跳转，否则想听语音会直接跳走
            if (target.closest('audio')) return;

            var talk = target.closest('[data-act="talk"]');
            if (talk) {
                event.preventDefault();
                openTalk(Number(talk.getAttribute('data-id')));
                return;
            }

            var card = target.closest('.goods');
            if (card && card.getAttribute('data-id')) {
                goDetail(card.getAttribute('data-id'));
            }
        });
    }
}

/** 打开商品详情页。单独抽一层，方便自检脚本替换掉页面跳转来断言"点到了哪张卡" */
function goDetail(id) {
    location.href = 'goods.html?id=' + id;
}

/** 首页直接私信卖家：未登录先去登录，登录完回到这张卡对应的详情页 */
function openTalk(goodsId) {
    var goods = goodsById(goodsId);
    if (!goods) return;
    if (!App.user) {
        location.href = 'login.html?next=' + encodeURIComponent('goods.html?id=' + goodsId);
        return;
    }
    if (goods.userId === App.user.id) {
        location.href = 'goods.html?id=' + goodsId;
        return;
    }
    location.href = 'chat.html?peer=' + encodeURIComponent(goods.userId) +
        '&name=' + encodeURIComponent(goods.seller || '卖家') +
        '&topic=' + encodeURIComponent(goods.name) +
        '&from=goods';
}

function goodsById(id) {
    for (var i = 0; i < db.goods.length; i++) {
        if (db.goods[i].id === id) return db.goods[i];
    }
    return null;
}

function drawGoods() {
    var box = document.querySelector('.goods-list');
    var list = homeList();
    var html = '';
    var show = 0;
    var pendingShow = 0;
    for (var i = 0; i < list.length; i++) {
        var g = list[i];
        if (curCate !== '全部' && g.cate !== curCate) continue;
        var searchable = (g.name + ' ' + g.tag + ' ' + g.description + ' ' + g.campus).toLowerCase();
        if (curKey && searchable.indexOf(curKey) < 0) continue;
        show += 1;
        var pending = g.status === '待审核';
        if (pending) pendingShow += 1;
        // 日期控件与语音控件的数据来自后端字段：tradeDeadline / audioUrl
        // 统一塞进固定高度的 .g-extra 槽位：没有附加信息也占这一行，
        // 这样每张卡的内部结构完全一致，高度才能完全相等。
        var extra = '';
        if (g.tradeDeadline) {
            extra += '<span class="due">可交易至 ' + escapeHtml(String(g.tradeDeadline).slice(5)) + '</span>';
        }
        if (g.audioUrl) {
            extra += '<audio class="g-audio" controls preload="none" src="' + escapeHtml(g.audioUrl) + '"></audio>';
        }
        html += '<div class="goods' + (pending ? ' pending' : '') + '" data-id="' + g.id + '">' +
            '<div class="pic"><img loading="lazy" decoding="async" src="' + escapeHtml(g.img) + '" alt="' + escapeHtml(g.name) + '">' +
            (pending ? '<span class="pending-tag">审核中 · 仅自己可见</span>'
                     : '<span class="g-talk" data-act="talk" data-id="' + g.id + '">私信</span>') +
            '</div>' +
            '<div class="info">' +
            '<h4>' + escapeHtml(g.name) + '</h4>' +
            '<div class="prow"><div class="price"><i>¥</i>' + money(g.price) + '</div>' +
            '<div class="old">原价 ¥' + money(g.old) + '</div>' +
            '<div class="cond">' + escapeHtml(g.cond) + '</div></div>' +
            '<div class="g-extra">' + extra + '</div>' +
            '<div class="meta"><div class="who">' + escapeHtml(g.seller) + ' · ' +
            escapeHtml(g.campus) + ' · ' + escapeHtml(g.dorm) + '</div>' +
            '<div class="see">' + (pending ? '待管理员审核' : '浏览 ' + money(g.view) + ' · 想要 ' + g.want) + '</div></div>' +
            '</div></div>';
    }
    if (show === 0) {
        html = '<div class="empty">没有找到相关闲置，换个关键词试试<br><span>点击这里清空筛选条件</span></div>';
    }
    box.innerHTML = html + '<div class="clear"></div>';
    drawCount();

    // 提示条：告诉用户"你刚发的东西在这儿，只是还没审核"
    var tip = document.querySelector('.pending-tip');
    if (tip) {
        tip.hidden = !pendingShow;
        tip.textContent = pendingShow
            ? '你有 ' + pendingShow + ' 件商品正在审核，通过后会自动出现在这里的「全部二手商品」中（管理员在「管理后台」点通过）。'
            : '';
    }
}

function drawCount() {
    var items = document.querySelectorAll('.stat-item b');
    if (items.length >= 4) {
        items[0].innerHTML = money(db.stats.onSale || onSaleList().length);
        items[1].innerHTML = money(db.stats.users || 1);
        items[2].innerHTML = money(db.stats.today || 0);
        items[3].innerHTML = money(db.stats.wants || 0);
    }
}

async function drawRecommendations() {
    var box = document.querySelector('.ai-list');
    try {
        var result = await api.recommendations();
        if (!result.matches || !result.matches.length) {
            box.innerHTML = '<div class="empty">发布求购需求后，AI 会根据物品描述为你推荐闲置</div>';
            return;
        }
        var html = '';
        for (var i = 0; i < result.matches.length && i < 3; i++) {
            var match = result.matches[i];
            html += '<div class="ai-card">' +
                '<div class="pic"><img loading="lazy" decoding="async" src="' + escapeHtml(match.img) + '" alt="' + escapeHtml(match.name) + '"></div>' +
                '<div class="info"><h4>' + escapeHtml(match.name) + '</h4>' +
                '<div class="prow"><div class="price"><i>¥</i>' + money(match.price) + '</div>' +
                '<div class="rate">匹配度 ' + match.score + '%</div></div>' +
                '<p>' + matchLabel(match.source) + ' · ' + escapeHtml(match.tag || '基于物品描述理解') + '</p>' +
                '</div></div>';
        }
        box.innerHTML = html + '<div class="clear"></div>';
    } catch (error) {
        box.innerHTML = '<div class="empty">AI 推荐暂不可用，请稍后刷新</div>';
    }
}

App.ready.then(function () {
    drawCate();
    drawGoods();
    drawRecommendations();
    bindHomeEvents();
}).catch(function () {});

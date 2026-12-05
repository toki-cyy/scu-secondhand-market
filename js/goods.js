/**
 * 商品详情页（goods.html?id=36）
 *
 * 为什么要单独一页：首页卡片只有 380px，描述、多个标签、语音介绍都塞不下；
 * 更关键的是买家需要一个「能直接发给别人」的链接，以及一个明确的「私信卖家」入口。
 * 数据只拉一条：GET /api/goods/:id（顺带返回同卖家其他在售件）。
 */
(function () {
    var current = null;
    var others = [];

    function q(sel) { return document.querySelector(sel); }
    function setText(sel, text) {
        var el = q(sel);
        if (el) el.textContent = text;
    }

    function readId() {
        var raw = new URLSearchParams(location.search).get('id');
        return raw && /^\d+$/.test(raw) ? Number(raw) : 0;
    }

    function talkUrl(goods) {
        return 'chat.html?peer=' + encodeURIComponent(goods.userId) +
            '&name=' + encodeURIComponent(goods.seller || '卖家') +
            '&topic=' + encodeURIComponent(goods.name) +
            '&from=goods';
    }

    function renderTags(goods) {
        var box = q('.gd-tags');
        if (!box) return;
        var list = String(goods.tag || '').split(/[,，、\s]+/).filter(Boolean);
        if (goods.cate && list.indexOf(goods.cate) < 0) list.unshift(goods.cate);
        if (!list.length) {
            box.innerHTML = '<span class="gd-tag mute">卖家未打标签</span>';
            return;
        }
        box.innerHTML = list.map(function (tag) {
            return '<span class="gd-tag">' + escapeHtml(tag) + '</span>';
        }).join('');
    }

    function renderActions(goods) {
        var btn = q('.gd-talk');
        var msg = q('.gd-msg');
        var hint = q('.gd-hint');
        var pending = goods.status === '待审核';
        var mine = App.user && goods.userId === App.user.id;

        // 每次重绘先把按钮恢复成默认态，否则"匿名 → 登录"后文案会留着上一轮的字
        btn.disabled = false;
        btn.classList.remove('off');
        btn.textContent = '私信卖家';
        btn.onclick = null;
        if (hint) hint.textContent = '同校当面交易 · 平台零佣金';

        if (pending) {
            msg.hidden = false;
            msg.className = 'gd-msg warn';
            msg.textContent = '这件闲置还在审核中，通过后才会对所有人展示；现在只有你自己能看到这个页面。';
        } else {
            msg.hidden = true;
        }

        if (mine) {
            btn.textContent = '这是你发布的闲置';
            btn.disabled = true;
            btn.classList.add('off');
            if (hint) hint.textContent = '别人的咨询会出现在「私信消息」里';
            return;
        }

        if (!App.user) {
            btn.textContent = '登录后私信卖家';
            btn.onclick = function () {
                location.href = 'login.html?next=' + encodeURIComponent('goods.html?id=' + goods.id);
            };
            return;
        }

        btn.onclick = function () { location.href = talkUrl(goods); };
    }

    function renderOthers() {
        var wrap = q('.gd-others');
        var list = q('.gd-other-list');
        if (!wrap || !list) return;
        if (!others.length) {
            wrap.hidden = true;
            return;
        }
        wrap.hidden = false;
        list.innerHTML = others.map(function (item) {
            return '<a class="gd-other" href="goods.html?id=' + item.id + '">' +
                '<div class="pic"><img loading="lazy" src="' + escapeHtml(item.img) + '" alt="' + escapeHtml(item.name) + '"></div>' +
                '<h4>' + escapeHtml(item.name) + '</h4>' +
                '<div class="price"><i>¥</i>' + money(item.price) + '</div>' +
                '</a>';
        }).join('');
    }

    function render(goods) {
        var title = q('title');
        if (title) title.textContent = goods.name + '｜校园二手集市';

        var img = q('.c-img');
        if (img) {
            img.src = goods.img;
            img.alt = goods.name;
        }
        setText('.gd-right h2', goods.name);
        setText('.c-price', money(goods.price));
        setText('.c-old', '原价 ¥' + money(goods.old));
        setText('.c-cond', goods.cond || '成色未填');
        setText('.c-cate-text', goods.cate || '—');
        setText('.c-campus', goods.campus || '—');
        setText('.c-dorm', goods.dorm || goods.campus || '面议');
        setText('.c-due', goods.tradeDeadline ? '可交易至 ' + String(goods.tradeDeadline).slice(0, 10) : '长期有效');
        setText('.c-view', '浏览 ' + money(goods.view) + ' · 想要 ' + money(goods.want));
        setText('.c-desc', goods.description || '卖家没有填写描述，可以直接私信问细节。');

        var cateLink = q('.c-cate');
        if (cateLink && goods.cate) cateLink.textContent = goods.cate;
        setText('.crumb .c-name', goods.name);

        var audio = q('.c-audio');
        if (audio) {
            audio.innerHTML = goods.audioUrl
                ? '<p class="gd-audio-label">卖家语音介绍</p><audio controls preload="none" src="' + escapeHtml(goods.audioUrl) + '"></audio>'
                : '';
        }

        setText('.c-seller', goods.seller || '匿名同学');
        setText('.c-seller-meta', [goods.campus, goods.dorm].filter(Boolean).join(' · '));
        var avatar = q('.c-avatar');
        if (avatar) avatar.textContent = String(goods.seller || '同').slice(0, 1);

        renderTags(goods);
        renderActions(goods);
    }

    function renderError(message) {
        var right = q('.gd-right');
        if (right) {
            right.innerHTML = '<h2>这件闲置打不开了</h2>' +
                '<p class="gd-desc">' + escapeHtml(message) + '</p>' +
                '<div class="gd-actions"><a class="btn gd-back" href="index.html">回首页继续逛</a></div>';
        }
        var pic = q('.gd-pic');
        if (pic) pic.innerHTML = '<div class="gd-404">404</div>';
        var others2 = q('.gd-others');
        if (others2) others2.hidden = true;
    }

    async function load() {
        var id = readId();
        if (!id) {
            renderError('链接里没有商品编号，可能是复制时漏了 ?id= 后面的数字。');
            return;
        }
        try {
            var result = await api.goodsDetail(id);
            current = result.goods;
            others = result.others || [];
            render(current);
            renderOthers();
        } catch (error) {
            renderError(error.message || '商品不存在或已被删除');
        }
    }

    // 暴露给自检脚本与"换账号后刷新本页"用：不用刷新浏览器也能按当前登录态重绘按钮
    window.GoodsPage = {
        load: load,
        talkUrl: function () { return current ? talkUrl(current) : ''; },
        goods: function () { return current; }
    };

    App.ready.then(load).catch(function (error) {
        renderError('页面初始化失败：' + (error && error.message ? error.message : '无法读取后端数据'));
    });
})();

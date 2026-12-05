var currentSessionId = null;

function sessionById(id) {
    return db.sessions.find(function (session) { return session.id === id; });
}

function drawSessions() {
    var leftBox = document.querySelector('.chat .left');
    var html = '';
    for (var i = 0; i < db.sessions.length; i++) {
        var session = db.sessions[i];
        var cls = session.id === currentSessionId ? 'item on' : 'item';
        html += '<div class="' + cls + '" onclick="pick(' + session.id + ')">' +
            '<b>' + escapeHtml(session.name) + '</b><span>' + escapeHtml(session.last) + '</span></div>';
    }
    leftBox.innerHTML = '<h4>我的会话（' + db.sessions.length + '）</h4>' + html;
    // 会话多的时候，"当前这条"可能在列表下方，滚到可见位置，别让用户以为没切过去
    var active = leftBox.querySelector('.item.on');
    if (active && active.scrollIntoView) active.scrollIntoView({ block: 'nearest' });
}

function drawMsgs() {
    var session = sessionById(currentSessionId);
    var msgBox = document.querySelector('.msgs');
    var messages = session ? session.messages || [] : [];
    if (!messages.length) {
        var who = session && session.peerName ? escapeHtml(session.peerName) : '对方';
        msgBox.innerHTML = '<div class="msgs-empty">' +
            '<b>和 ' + who + ' 的对话还没开始</b>' +
            '<span>先把约见时间、地点和价格说清楚，当面交易更安全。</span></div>';
        return;
    }
    msgBox.innerHTML = messages.map(function (message) {
        var cls = message.who === 'me' ? 'line you' : 'line';
        return '<div class="' + cls + '"><div class="msg">' + escapeHtml(message.text) + '</div></div>';
    }).join('');
    msgBox.scrollTop = msgBox.scrollHeight;
}

function pick(id) {
    currentSessionId = id;
    drawSessions();
    drawMsgs();
    var session = sessionById(id);
    if (session && session.name === '平台通知') {
        alert('平台通知：商品审核与语义匹配结果会在此处同步');
    }
}

async function sendMsg() {
    if (!App.user) {
        alert('发送私信前请先登录');
        location.href = 'login.html?next=chat.html';
        return;
    }
    var input = document.querySelector('.msg-input');
    var text = input.value.trim();
    if (!text) return alert('请先输入私信内容');
    var button = document.querySelector('.send-btn');
    button.disabled = true;
    try {
        var result = await api.sendMessage(currentSessionId, text);
        var session = sessionById(currentSessionId);
        if (session) {
            session.messages = session.messages || [];
            session.messages.push(result.message);
            session.last = text;
        }
        input.value = '';
        drawSessions();
        drawMsgs();
    } catch (error) {
        handleApiFailure(error);
    } finally {
        button.disabled = false;
    }
}

/**
 * 打开「我 ↔ 指定卖家」的会话。
 * 从求购大厅 / 商品详情点「联系卖家」会带 ?peer=<卖家账号>&name=&topic= 过来，
 * 这里让后端建或取这条会话，然后直接选中它 —— 这样进去就是那个人的聊天窗口，
 * 而不是一个默认的通用私信页。
 */
async function openPeerSession() {
    var params = new URLSearchParams(location.search);
    var peerId = Number(params.get('peer') || 0);
    if (!peerId) return;

    if (!App.user) {
        location.href = 'login.html?next=' + encodeURIComponent('chat.html' + location.search);
        return;
    }

    var peerName = params.get('name') || '卖家';
    var topic = params.get('topic') || '';
    var result = await api.openSession({ peerId: peerId, peerName: peerName, topic: topic });
    var session = result.session;
    var existed = db.sessions.filter(function (item) { return item.id === session.id; })[0];
    if (existed) {
        existed.name = session.name;
        existed.last = session.last;
        existed.messages = session.messages;
    } else {
        db.sessions.unshift(session);
    }
    currentSessionId = session.id;

    // 地址栏只留 chat.html，刷新不会重复建会话
    history.replaceState(null, '', 'chat.html');

    // 顶部显示「正在和谁聊」，并把静态商品条换成这次求购的上下文
    var bar = document.querySelector('.peer-bar');
    if (bar) {
        bar.hidden = false;
        bar.innerHTML = '正在与 <b>' + escapeHtml(session.peerName || peerName) + '</b> 私信' +
            (topic ? ' · 关于「' + escapeHtml(topic) + '」' : '');
    }
    var goodsBar = document.querySelector('.goods-bar');
    if (goodsBar) goodsBar.hidden = true;

    var input = document.querySelector('.msg-input');
    if (topic && input && !input.value) {
        /**
         * 开场白按来源分两种，别搞反了买卖方向：
         * - from=want：从求购大厅点「我有这件」过来，我是卖家，对方在求购
         * - 其他（含 from=goods）：从商品详情点「私信卖家」过来，我是买家，对方在卖
         */
        var from = params.get('from');
        input.value = from === 'want'
            ? '你好，我看到你在求购「' + topic + '」，我这边正好有，方便聊一下吗？'
            : '你好，我看到你在卖「' + topic + '」，还在吗？方便约个时间看货吗？';
    }
}

App.ready.then(async function () {
    try {
        await openPeerSession();
    } catch (error) {
        handleApiFailure(error);
    }
    if (!currentSessionId) {
        currentSessionId = db.sessions[0] ? db.sessions[0].id : null;
    }
    drawSessions();
    drawMsgs();
    document.querySelector('.send-btn').onclick = sendMsg;
    document.querySelector('.msg-input').onkeyup = function (event) {
        if (event.key === 'Enter') sendMsg();
    };
}).catch(function (error) {
    console.error('[chat] 初始化失败', error);
});

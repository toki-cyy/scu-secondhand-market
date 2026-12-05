function maskEmail(value) {
    if (!value) return '未绑定';
    var parts = String(value).split('@');
    return parts[0].slice(0, 1) + '***@' + parts[1];
}

function maskPhone(value) {
    if (!value) return '未绑定';
    return String(value).slice(0, 3) + '****' + String(value).slice(-4);
}

function appendRow(table, html) {
    var tr = document.createElement('tr');
    tr.innerHTML = html;
    rowsBox(table).appendChild(tr);
}

function drawSummary(users) {
    var messageCount = 0;
    db.sessions.forEach(function (session) {
        messageCount += (session.messages || []).length;
    });
    document.querySelector('.d-users').innerHTML = users.length + '<i>人</i>';
    document.querySelector('.d-goods').innerHTML = db.goods.length + '<i>件</i>';
    document.querySelector('.d-wants').innerHTML = db.wants.length + '<i>条</i>';
    document.querySelector('.d-tags').innerHTML = db.tags.length + '<i>个</i>';
    document.querySelector('.d-messages').innerHTML = messageCount + '<i>条</i>';
}

function drawUsers(users) {
    var table = document.querySelector('.viewer-users');
    users.forEach(function (user) {
        appendRow(table, '<td>' + escapeHtml(user.studentId) + '</td>' +
            '<td>' + escapeHtml(user.name) + '</td>' +
            '<td>' + (user.role === 'admin' ? '<span class="role-badge admin">管理员</span>' : '<span class="role-badge">学生</span>') + '</td>' +
            '<td>' + escapeHtml(user.campus || '-') + '</td>' +
            '<td>' + escapeHtml(maskEmail(user.email)) + '</td>' +
            '<td>' + escapeHtml(maskPhone(user.phone)) + '</td>');
    });
}

function drawGoods() {
    var table = document.querySelector('.viewer-goods');
    db.goods.slice(0, 30).forEach(function (goods) {
        appendRow(table, '<td>#' + goods.id + '</td>' +
            '<td>' + escapeHtml(goods.name) + '</td>' +
            '<td>' + escapeHtml(goods.cate) + '</td>' +
            '<td>¥' + money(goods.price) + '</td>' +
            '<td>' + escapeHtml(goods.status) + '</td>' +
            '<td>' + escapeHtml(goods.seller) + '</td>' +
            '<td>' + escapeHtml(goods.campus + ' · ' + goods.dorm) + '</td>');
    });
}

function drawWants() {
    var table = document.querySelector('.viewer-wants');
    db.wants.slice(0, 30).forEach(function (want) {
        appendRow(table, '<td>#' + want.id + '</td>' +
            '<td>' + escapeHtml(want.name) + '</td>' +
            '<td>' + escapeHtml(want.cate) + '</td>' +
            '<td>¥' + money(want.budget) + '</td>' +
            '<td>' + escapeHtml(want.state) + '</td>' +
            '<td>' + escapeHtml(want.user) + '</td>');
    });
}

function drawTags() {
    var table = document.querySelector('.viewer-tags');
    db.tags.forEach(function (tag) {
        appendRow(table, '<td>' + escapeHtml(tag.name) + '</td>' +
            '<td>' + escapeHtml(tag.cate) + '</td>' +
            '<td>' + tag.weight + '</td>' +
            '<td>' + money(tag.use) + '</td>' +
            '<td>' + money(tag.week) + '</td>' +
            '<td>' + (tag.on ? '启用' : '停用') + '</td>');
    });
}

function drawSessions() {
    var table = document.querySelector('.viewer-sessions');
    db.sessions.forEach(function (session) {
        appendRow(table, '<td>' + escapeHtml(session.name) + '</td>' +
            '<td>' + escapeHtml(session.last) + '</td>' +
            '<td>' + (session.messages || []).length + '</td>');
    });
}

function drawMessages() {
    var table = document.querySelector('.viewer-messages');
    db.sessions.forEach(function (session) {
        (session.messages || []).forEach(function (message) {
            appendRow(table, '<td>' + escapeHtml(session.name) + '</td>' +
                '<td>' + (message.who === 'me' ? '平台用户' : '对方') + '</td>' +
                '<td>' + escapeHtml(message.text) + '</td>' +
                '<td>' + escapeHtml(String(message.createdAt || '').replace('T', ' ').slice(0, 19)) + '</td>');
        });
    });
}

async function loadViewerData(showError) {
    try {
        var results = await Promise.all([api.adminUsers(), api.bootstrap()]);
        var userResult = results[0];
        var appResult = results[1];
        db.goods = appResult.goods;
        db.wants = appResult.wants;
        db.tags = appResult.tags;
        db.sessions = appResult.sessions;
        db.stats = appResult.stats;
        clearRows(document.querySelector('.viewer-users'));
        clearRows(document.querySelector('.viewer-goods'));
        clearRows(document.querySelector('.viewer-wants'));
        clearRows(document.querySelector('.viewer-tags'));
        clearRows(document.querySelector('.viewer-sessions'));
        clearRows(document.querySelector('.viewer-messages'));
        drawSummary(userResult.users);
        drawUsers(userResult.users);
        drawGoods();
        drawWants();
        drawTags();
        drawSessions();
        drawMessages();
        document.querySelector('.viewer-updated').textContent =
            new Date().toLocaleTimeString('zh-CN', { hour12: false });
    } catch (error) {
        if (showError !== false) handleApiFailure(error);
    }
}

App.ready.then(async function () {
    if (!App.user || App.user.role !== 'admin') {
        alert('请先使用管理员账号登录');
        location.replace('login.html?next=data-viewer.html');
        return;
    }
    await loadViewerData(true);
    setInterval(function () {
        if (document.visibilityState === 'visible') loadViewerData(false);
    }, 5000);
}).catch(function () {});

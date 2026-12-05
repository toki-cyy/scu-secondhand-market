var userTable;
var userList = [];
var userKey = '';

function maskEmail(email) {
    if (!email) return '未绑定';
    var parts = String(email).split('@');
    return parts[0].slice(0, 1) + '***@' + parts[1];
}

function maskPhone(phone) {
    if (!phone) return '未绑定';
    return String(phone).slice(0, 3) + '****' + String(phone).slice(-4);
}

function drawUsers() {
    clearRows(userTable);
    var list = userList.filter(function (user) {
        return !userKey || (user.studentId + user.name + user.campus).toLowerCase().indexOf(userKey) >= 0;
    });
    list.forEach(function (user) {
        var tr = document.createElement('tr');
        tr.innerHTML = '<td>' + escapeHtml(user.studentId) + '</td>' +
            '<td>' + escapeHtml(user.name) + '</td>' +
            '<td>' + (user.role === 'admin' ? '<span class="role-badge admin">管理员</span>' : '<span class="role-badge">学生</span>') + '</td>' +
            '<td>' + escapeHtml(user.campus || '-') + '</td>' +
            '<td>' + escapeHtml(maskEmail(user.email)) + '</td>' +
            '<td>' + escapeHtml(maskPhone(user.phone)) + '</td>' +
            '<td>' + escapeHtml(String(user.createdAt || '').slice(0, 10)) + '</td>';
        rowsBox(userTable).appendChild(tr);
    });
    if (!list.length) {
        rowsBox(userTable).insertAdjacentHTML('beforeend', '<tr><td colspan="7" class="empty">没有符合条件的用户</td></tr>');
    }
    document.querySelector('.u-count').textContent = userList.length;
}

async function loadUsers(showError) {
    try {
        var result = await api.adminUsers();
        userList = result.users;
        drawUsers();
    } catch (error) {
        if (showError !== false) handleApiFailure(error);
    }
}

App.ready.then(function () {
    if (!App.user || App.user.role !== 'admin') return;
    userTable = document.querySelector('.user-table');
    loadUsers(true);
    setInterval(function () {
        if (document.visibilityState === 'visible') loadUsers(false);
    }, 5000);
    document.querySelector('.u-search').onclick = function () {
        userKey = document.querySelector('.u-key').value.trim().toLowerCase();
        drawUsers();
    };
    document.querySelector('.u-key').onkeyup = function (event) {
        if (event.key === 'Enter') document.querySelector('.u-search').onclick();
    };
}).catch(function () {});

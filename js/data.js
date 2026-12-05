var db = {
    goods: [],
    wants: [],
    tags: [],
    sessions: [],
    campuses: ['江安', '望江', '华西', '眉山'],
    categories: ['教材书籍', '数码电子', '宿舍生活', '运动器材', '乐器音响', '服饰箱包'],
    stats: { onSale: 0, pending: 0, wants: 0, tags: 0, users: 0, today: 0 }
};

var App = {
    user: null,
    similarity: null,
    ai: null,
    ready: null
};

function escapeHtml(value) {
    return String(value == null ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function money(n) {
    return String(Number(n) || 0).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function rowsBox(table) {
    return table.tBodies.length ? table.tBodies[0] : table;
}

function clearRows(table) {
    var box = rowsBox(table);
    for (var i = box.children.length - 1; i > 0; i--) {
        box.removeChild(box.children[i]);
    }
}

function matchLabel(source) {
    return source === 'ai' ? 'AI 语义匹配' : '本地语义匹配';
}

async function apiRequest(method, url, body) {
    if (location.protocol === 'file:') {
        throw new Error('请不要直接双击 HTML 页面。请双击项目根目录的“一键启动.bat”或 start-ershou3.bat，再使用打开的浏览器页面。');
    }
    var options = {
        method: method,
        headers: {},
        credentials: 'same-origin'
    };
    if (body !== undefined) {
        options.headers['Content-Type'] = 'application/json';
        options.body = JSON.stringify(body);
    }
    var response;
    try {
        response = await fetch(url, options);
    } catch (error) {
        throw new Error('无法连接后端服务，请先运行 node server.js');
    }
    var data = {};
    try {
        data = await response.json();
    } catch (error) {
        throw new Error('后端返回了无法解析的数据');
    }
    if (!response.ok || data.ok === false) {
        var apiError = new Error(data.error || '请求失败');
        apiError.status = response.status;
        throw apiError;
    }
    return data;
}

var api = {
    bootstrap: function () {
        return apiRequest('GET', '/api/bootstrap');
    },
    login: function (studentId, password) {
        return apiRequest('POST', '/api/auth/login', { studentId: studentId, password: password });
    },
    register: function (payload) {
        return apiRequest('POST', '/api/auth/register', payload);
    },
    captcha: function () {
        return apiRequest('GET', '/api/auth/captcha');
    },
    requestPasswordReset: function (payload) {
        return apiRequest('POST', '/api/auth/password-reset/request', payload);
    },
    confirmPasswordReset: function (payload) {
        return apiRequest('POST', '/api/auth/password-reset/confirm', payload);
    },
    logout: function () {
        return apiRequest('POST', '/api/auth/logout');
    },
    createGoods: function (payload) {
        return apiRequest('POST', '/api/goods', payload);
    },
    upload: function (payload) {
        return apiRequest('POST', '/api/uploads', payload);
    },
    aiDescribe: function (payload) {
        return apiRequest('POST', '/api/ai/describe', payload);
    },
    createWant: function (payload) {
        return apiRequest('POST', '/api/wants', payload);
    },
    deleteWant: function (id) {
        return apiRequest('DELETE', '/api/wants/' + id);
    },
    recommendations: function () {
        return apiRequest('GET', '/api/recommendations');
    },
    adminUsers: function () {
        return apiRequest('GET', '/api/admin/users');
    },
    approveGoods: function (id) {
        return apiRequest('PATCH', '/api/goods/' + id + '/approve');
    },
    rejectGoods: function (id) {
        return apiRequest('PATCH', '/api/goods/' + id + '/reject');
    },
    addTag: function (payload) {
        return apiRequest('POST', '/api/tags', payload);
    },
    updateTag: function (id, payload) {
        return apiRequest('PATCH', '/api/tags/' + id, payload);
    },
    deleteTag: function (id) {
        return apiRequest('DELETE', '/api/tags/' + id);
    },
    getMessages: function (sessionId) {
        return apiRequest('GET', '/api/sessions/' + sessionId + '/messages');
    },
    sendMessage: function (sessionId, text) {
        return apiRequest('POST', '/api/sessions/' + sessionId + '/messages', { text: text });
    },
    /** 打开「我 ↔ 卖家」的私信会话（没有则由后端建一条） */
    openSession: function (payload) {
        return apiRequest('POST', '/api/sessions', payload);
    },
    /** 智能识标签 + 语义匹配预览（发布页边写描述边调） */
    aiAnalyze: function (payload) {
        return apiRequest('POST', '/api/ai/analyze', payload);
    },
    /** 商品详情：一条商品 + 同卖家其他在售件 */
    goodsDetail: function (id) {
        return apiRequest('GET', '/api/goods/' + encodeURIComponent(id));
    }
};

function currentPage() {
    return location.pathname.split('/').pop() || 'index.html';
}

function isAdminPage() {
    return /^admin(?:_|\.)/.test(currentPage());
}

function showBootError(message) {
    var box = document.createElement('div');
    box.className = 'app-error';
    box.innerHTML = '<b>后端服务未连接</b><span>' + escapeHtml(message) + '</span>';
    document.body.insertBefore(box, document.body.firstChild);
}

function updateLoginNav() {
    var enter = document.querySelector('.nav a.enter');
    if (!enter) {
        var adminLogout = document.querySelector('.nav a[href="login.html"]');
        if (adminLogout && App.user) {
            adminLogout.onclick = async function (event) {
                event.preventDefault();
                try {
                    await api.logout();
                } finally {
                    location.href = 'login.html';
                }
            };
        }
        return;
    }
    if (!App.user) {
        enter.textContent = '登录 / 注册';
        enter.href = 'login.html';
        enter.onclick = null;
        return;
    }
    enter.textContent = App.user.name + ' · 退出';
    enter.href = '#';
    enter.onclick = async function (event) {
        event.preventDefault();
        try {
            await api.logout();
        } finally {
            location.href = 'login.html';
        }
    };
}

function protectAdminPage() {
    if (!isAdminPage() || App.user?.role === 'admin') {
        return;
    }
    alert('管理员页面需要管理员账号登录');
    location.replace('login.html?next=' + encodeURIComponent(currentPage()));
}

function handleApiFailure(error) {
    if (error.status === 401) {
        alert('登录状态已失效，请重新登录');
        location.href = 'login.html?next=' + encodeURIComponent(currentPage());
        return;
    }
    alert(error.message);
}

App.ready = (async function () {
    try {
        var data = await api.bootstrap();
        db.goods = data.goods;
        db.wants = data.wants;
        db.tags = data.tags;
        db.sessions = data.sessions;
        db.campuses = data.campuses;
        db.categories = data.categories;
        db.stats = data.stats;
        App.user = data.user;
        App.similarity = data.similarity;
        App.ai = data.ai;
        updateLoginNav();
        protectAdminPage();
        return data;
    } catch (error) {
        showBootError(error.message);
        throw error;
    }
})();

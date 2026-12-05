var loginMode = 'login';

function setLoginMode(mode) {
    loginMode = mode;
    var title = document.querySelector('.login .form h2');
    var button = document.querySelector('.lg-btn');
    var nameField = document.querySelector('.lg-name-field');
    var campusField = document.querySelector('.lg-campus-field');
    var recoveryFields = document.querySelector('.lg-recovery-fields');
    var helper = document.querySelector('.lg-helper');
    var back = document.querySelector('.login-mode-back');
    if (mode === 'register') {
        title.textContent = '注册校园账号';
        button.textContent = '创建账号并登录';
        if (nameField) nameField.classList.remove('hidden');
        if (campusField) campusField.classList.remove('hidden');
        if (recoveryFields) recoveryFields.classList.remove('hidden');
        if (back) back.classList.add('show');
        helper.textContent = '使用四川大学 13 位统一学号注册，一个学号对应一个账号。';
    } else {
        title.textContent = '校园账号登录';
        button.textContent = '登录系统';
        if (nameField) nameField.classList.add('hidden');
        if (campusField) campusField.classList.add('hidden');
        if (recoveryFields) recoveryFields.classList.add('hidden');
        if (back) back.classList.remove('show');
        helper.textContent = '学生和管理员使用统一入口，系统登录后自动识别身份。';
    }
    setError('');
}

function setError(message) {
    var box = document.querySelector('.lg-error');
    if (!box) return;
    box.textContent = message;
    box.classList.toggle('show', Boolean(message));
}

async function submitLogin() {
    var studentId = document.querySelector('.lg-id').value.trim();
    var password = document.querySelector('.lg-pass').value;
    setError('');
    if (!/^\d{13}$/.test(studentId)) {
        setError('学号须为 13 位数字，例如：2026141500001');
        document.querySelector('.lg-id').focus();
        return;
    }
    if (!password) {
        setError('请输入密码');
        return;
    }
    var button = document.querySelector('.lg-btn');
    button.disabled = true;
    button.textContent = loginMode === 'register' ? '正在创建…' : '登录中…';
    try {
        var result;
        if (loginMode === 'register') {
            if (password.length < 8) throw new Error('注册密码至少需要 8 位');
            var name = document.querySelector('.lg-name').value.trim();
            if (name.length < 2) throw new Error('请填写姓名或昵称');
            var email = document.querySelector('.lg-email').value.trim();
            var phone = document.querySelector('.lg-phone').value.trim();
            if (!email && !phone) throw new Error('请至少填写找回密码邮箱或手机号');
            result = await api.register({
                studentId: studentId,
                password: password,
                name: name,
                campus: document.querySelector('.lg-campus').value,
                email: email,
                phone: phone
            });
        } else {
            result = await api.login(studentId, password);
        }
        if (new URLSearchParams(location.search).get('next') === 'admin.html' && result.user.role !== 'admin') {
            await api.logout();
            throw new Error('该学号不是管理员账号，不能进入管理后台');
        }
        var params = new URLSearchParams(location.search);
        var next = params.get('next');
        // 允许 goods.html?id=36 这类带参数的站内地址（只放行白名单字符，避免被塞外链）
        if (!next || !/^[a-zA-Z0-9_-]+\.html(\?[a-zA-Z0-9_=&%.-]*)?$/.test(next)) {
            next = result.user.role === 'admin' ? 'admin.html' : 'index.html';
        }
        location.href = next;
    } catch (error) {
        setError(error.message);
    } finally {
        button.disabled = false;
        button.textContent = loginMode === 'register' ? '创建账号并登录' : '登录系统';
    }
}

App.ready.then(function () {
    document.querySelector('.lg-btn').onclick = submitLogin;
    document.querySelector('.lg-pass').onkeyup = function (event) {
        if (event.key === 'Enter') submitLogin();
    };
    document.querySelectorAll('[data-mode]').forEach(function (link) {
        link.onclick = function (event) {
            event.preventDefault();
            setLoginMode(link.getAttribute('data-mode'));
        };
    });

    // 在线演示：一键填入学生账号，省得访客对着 13 位学号手动敲
    var fill = document.querySelector('[data-demo="student"]');
    if (fill) {
        fill.onclick = function () {
            document.querySelector('.lg-id').value = '2026131400001';
            document.querySelector('.lg-pass').value = 'ScuStudent2026!';
            setError('');
            fill.textContent = '已填入，点「登录系统」';
        };
    }

    var params = new URLSearchParams(location.search);
    if (params.get('mode') === 'register') {
        setLoginMode('register');
    }
    // 从其它页面被 303 送回来时（例如未登录提交求购），把原因显示出来
    if (params.get('formError')) {
        setError(params.get('formError'));
        var idInput = document.querySelector('.lg-id');
        if (idInput) idInput.focus();
    }
}).catch(function () {});

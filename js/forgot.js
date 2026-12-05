var captchaState = null;
var resetRequestState = null;
var resetBusy = false;

function resetError(message) {
    var box = document.querySelector('.reset-message');
    box.textContent = message || '';
    box.classList.toggle('show', Boolean(message));
}

function resetDemo(message) {
    var box = document.querySelector('.reset-demo');
    box.textContent = message || '';
    box.classList.toggle('hidden', !message);
    box.classList.toggle('show', Boolean(message));
}

async function refreshCaptcha() {
    var image = document.querySelector('.captcha-image');
    var input = document.querySelector('.reset-captcha');
    try {
        var result = await api.captcha();
        captchaState = result;
        image.src = result.image;
        input.value = '';
    } catch (error) {
        resetError(error.message);
    }
}

function updateChannel() {
    var channel = document.querySelector('.reset-channel').value;
    var label = document.querySelector('.reset-contact-label');
    var input = document.querySelector('.reset-contact');
    if (channel === 'phone') {
        label.innerHTML = '注册手机号<em>*</em>';
        input.type = 'tel';
        input.maxLength = 11;
        input.placeholder = '请输入注册时绑定的 11 位手机号';
    } else {
        label.innerHTML = '注册邮箱<em>*</em>';
        input.type = 'email';
        input.maxLength = 120;
        input.placeholder = '请输入注册时绑定的邮箱';
    }
    input.value = '';
}

async function requestResetCode() {
    if (resetBusy) return;
    var studentId = document.querySelector('.reset-id').value.trim();
    var channel = document.querySelector('.reset-channel').value;
    var contact = document.querySelector('.reset-contact').value.trim();
    var answer = document.querySelector('.reset-captcha').value.trim();
    if (!/^\d{13}$/.test(studentId)) return resetError('学号须为 13 位数字');
    if (!contact) return resetError(channel === 'email' ? '请输入注册邮箱' : '请输入注册手机号');
    if (!answer) return resetError('请输入人机验证答案');
    if (!captchaState) return resetError('人机验证尚未加载');

    resetBusy = true;
    var button = document.querySelector('.reset-request-btn');
    button.disabled = true;
    button.textContent = '正在发送…';
    resetError('');
    resetDemo('');
    try {
        var result = await api.requestPasswordReset({
            studentId: studentId,
            channel: channel,
            contact: contact,
            captchaId: captchaState.challengeId,
            captchaAnswer: answer
        });
        resetRequestState = {
            studentId: studentId,
            channel: channel,
            contact: contact
        };
        document.querySelector('.reset-confirm').classList.remove('hidden');
        resetError('验证码已发送到 ' + result.maskedContact + '，有效期 ' + result.expiresInMinutes + ' 分钟。');
        if (result.demoCode) {
            resetDemo('演示验证码：' + result.demoCode + '（仅在本地演示环境显示）');
        }
        document.querySelector('.reset-code').focus();
    } catch (error) {
        resetError(error.message);
        await refreshCaptcha();
    } finally {
        resetBusy = false;
        button.disabled = false;
        button.textContent = '获取验证码';
    }
}

async function confirmReset() {
    if (resetBusy || !resetRequestState) return;
    var code = document.querySelector('.reset-code').value.trim();
    var password = document.querySelector('.reset-password').value;
    var confirmPassword = document.querySelector('.reset-password-confirm').value;
    if (!/^\d{6}$/.test(code)) return resetError('请输入 6 位验证码');
    if (password.length < 8 || password.length > 72) return resetError('新密码长度需为 8～72 位');
    if (password !== confirmPassword) return resetError('两次输入的新密码不一致');

    resetBusy = true;
    var button = document.querySelector('.reset-confirm-btn');
    button.disabled = true;
    button.textContent = '正在重置…';
    try {
        await api.confirmPasswordReset({
            studentId: resetRequestState.studentId,
            channel: resetRequestState.channel,
            contact: resetRequestState.contact,
            code: code,
            newPassword: password
        });
        alert('密码重置成功，请使用新密码重新登录。');
        location.href = 'login.html';
    } catch (error) {
        resetError(error.message);
    } finally {
        resetBusy = false;
        button.disabled = false;
        button.textContent = '确认重置密码';
    }
}

App.ready.then(function () {
    refreshCaptcha();
    document.querySelector('.captcha-image').onclick = refreshCaptcha;
    document.querySelector('.captcha-refresh').onclick = refreshCaptcha;
    document.querySelector('.reset-channel').onchange = updateChannel;
    document.querySelector('.reset-request-btn').onclick = requestResetCode;
    document.querySelector('.reset-confirm-btn').onclick = confirmReset;
}).catch(function () {});

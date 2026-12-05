var publishBusy = false;

// 本次发布用到的图片地址（上传成功后由后端返回）
var media = {
    imgUrl: ''
};

function defImg(cate) {
    if (cate === '教材书籍') return 'images/book.jpg';
    if (cate === '数码电子') return 'images/keyboard.jpg';
    if (cate === '宿舍生活') return 'images/lamp.jpg';
    if (cate === '运动器材') return 'images/basketball.jpg';
    if (cate === '乐器音响') return 'images/guitar.jpg';
    return 'images/backpack.jpg';
}

function field(selector) {
    return document.querySelector(selector);
}

/**
 * 页内提示条：替代 alert。alert 会被浏览器拦截/被用户快速点掉，
 * 出了问题看起来就像「按钮没反应」，所以所有反馈都落在页面上。
 */
function notify(text, kind) {
    var box = document.querySelector('.p-msg');
    if (!box) {
        alert(text);
        return;
    }
    box.hidden = !text;
    box.textContent = text || '';
    box.className = 'p-msg' + (kind ? ' ' + kind : '');
    if (text) box.scrollIntoView({ block: 'nearest' });
}

function setHint(key, text, ok) {
    var box = document.querySelector('.fhint[data-for="' + key + '"]');
    if (!box) return;
    box.textContent = text || '';
    box.className = 'fhint' + (text ? (ok === true ? ' ok' : ok === false ? ' bad' : '') : '');
}

function readForm() {
    return {
        name: field('.p-name').value.trim(),
        cate: field('.p-cate').value,
        price: Number(field('.p-price').value),
        oldPrice: Number(field('.p-old').value),
        cond: field('.p-cond').value,
        campus: field('.p-campus').value,
        location: field('.p-location').value.trim(),
        deadline: field('.p-deadline').value,
        tag: field('.p-tag').value.trim(),
        description: field('.p-desc').value.trim()
    };
}

var touched = {};

/**
 * 动态校验：每次输入都跑一遍，错误立即显示在字段下方，
 * 同时计算「还差几项」进度条。提交时再复用同一份规则，前后端规则保持一致。
 * showAll=false 时只提示用户碰过的字段，避免一进页面就满屏飘红。
 */
function validate(showAll) {
    var v = readForm();
    var errors = {};
    var okText = {};

    if (v.name.length < 2) errors.name = '物品名称至少 2 个字';
    else if (v.name.length > 100) errors.name = '物品名称不要超过 100 字';
    else okText.name = '✓ 名称可用';

    if (!(v.price > 0)) errors.price = '售价必须大于 0';
    else if (v.price > 100000) errors.price = '售价看起来不太合理';
    else okText.price = '✓ 价格有效';

    if (v.oldPrice && v.oldPrice < v.price) errors.oldPrice = '原价不能低于当前售价';
    else if (v.oldPrice) okText.oldPrice = '✓ 原价有效';

    if (!v.location) errors.location = '请填写校内交易地点，例如：江安图书馆北门';
    else okText.location = '✓ 地点已填写';

    if (v.deadline && new Date(v.deadline) <= new Date()) errors.deadline = '截止时间必须晚于当前时间';
    else if (v.deadline) okText.deadline = '✓ 截止时间有效';

    if (!v.tag) errors.tag = '至少填写一个标签，AI 匹配需要它';
    else okText.tag = '✓ 标签已填写';

    ['name', 'price', 'oldPrice', 'location', 'deadline', 'tag'].forEach(function (key) {
        if (errors[key]) {
            setHint(key, (showAll || touched[key]) ? errors[key] : '', false);
            return;
        }
        if (showAll || touched[key]) setHint(key, okText[key] || '', true);
    });
    if (!v.deadline) setHint('deadline', '不填则长期有效');

    var required = ['name', 'price', 'location', 'tag'];
    var done = required.filter(function (key) { return !errors[key]; }).length;
    var bar = document.querySelector('.p-bar');
    var label = document.querySelector('.p-progress');
    if (bar) bar.style.width = (done / required.length * 100) + '%';
    if (label) {
        label.textContent = done === required.length
            ? '必填项已完成，可以提交'
            : '还差 ' + (required.length - done) + ' 项必填';
    }

    return { value: v, errors: errors, valid: Object.keys(errors).length === 0 };
}

/* ------------------------- 名称联想 ------------------------- */

var suggestItems = [];

function buildSuggestIndex() {
    var seen = {};
    suggestItems = [];
    (db.goods || []).forEach(function (g) {
        var text = String(g.name || '').trim();
        if (text.length >= 2 && !seen[text]) {
            seen[text] = 1;
            suggestItems.push({ text: text, type: '历史商品' });
        }
    });
    (db.tags || []).forEach(function (t) {
        var text = String(t.name || '').trim();
        if (text.length >= 2 && !seen[text]) {
            seen[text] = 1;
            suggestItems.push({ text: text, type: '热门标签' });
        }
    });
}

function hideSuggest() {
    var box = document.querySelector('.suggest');
    if (box) box.hidden = true;
}

function drawSuggest(keyword) {
    var box = document.querySelector('.suggest');
    if (!box) return;
    var key = String(keyword || '').trim().toLowerCase();
    if (!key) {
        hideSuggest();
        return;
    }
    var list = suggestItems.filter(function (item) {
        return item.text.toLowerCase().indexOf(key) >= 0;
    }).slice(0, 8);
    if (!list.length) {
        hideSuggest();
        return;
    }
    box.innerHTML = list.map(function (item) {
        return '<div class="suggest-item" data-text="' + escapeHtml(item.text) + '">' +
            '<span>' + escapeHtml(item.text) + '</span>' +
            '<em>' + item.type + '</em></div>';
    }).join('');
    box.hidden = false;
    Array.prototype.forEach.call(box.querySelectorAll('.suggest-item'), function (row) {
        row.onclick = function () {
            field('.p-name').value = row.getAttribute('data-text');
            hideSuggest();
            validate();
        };
    });
}

/* ------------------------- 图片上传 ------------------------- */

function compressImage(file, maxSize, quality) {
    return new Promise(function (resolve, reject) {
        var image = new Image();
        var objectUrl = URL.createObjectURL(file);
        image.onload = function () {
            var scale = Math.min(1, maxSize / Math.max(image.width, image.height));
            var canvas = document.createElement('canvas');
            canvas.width = Math.round(image.width * scale);
            canvas.height = Math.round(image.height * scale);
            canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
            URL.revokeObjectURL(objectUrl);
            resolve(canvas.toDataURL('image/jpeg', quality));
        };
        image.onerror = function () {
            URL.revokeObjectURL(objectUrl);
            reject(new Error('图片读取失败'));
        };
        image.src = objectUrl;
    });
}

async function uploadImage(file) {
    if (!/^image\//.test(file.type)) throw new Error('请选择图片文件');
    setHint('image', '正在压缩并上传…');
    var dataUrl = await compressImage(file, 1280, 0.82);
    var result = await api.upload({ kind: 'image', mime: 'image/jpeg', data: dataUrl });
    media.imgUrl = result.url;
    field('.p-img').value = result.url;
    var preview = field('.p-preview');
    preview.src = result.url;
    preview.hidden = false;
    field('.media-hint').hidden = true;
    field('.p-img-clear').hidden = false;
    setHint('image', '✓ 图片已上传（' + Math.round(result.size / 1024) + ' KB）', true);
}

function clearImage() {
    media.imgUrl = '';
    field('.p-img').value = '';
    field('.p-img-file').value = '';
    var preview = field('.p-preview');
    preview.removeAttribute('src');
    preview.hidden = true;
    field('.media-hint').hidden = false;
    field('.p-img-clear').hidden = true;
    setHint('image', '');
}

/* ------------------------- AI 描述 ------------------------- */async function generateDescription() {
    var v = readForm();
    if (!v.name) {
        alert('先填写物品名称，AI 才知道要写什么');
        field('.p-name').focus();
        return;
    }
    var button = field('.p-ai');
    button.disabled = true;
    button.textContent = 'AI 生成中…';
    try {
        var result = await api.aiDescribe({
            name: v.name,
            cate: v.cate,
            cond: v.cond,
            price: v.price,
            oldPrice: v.oldPrice,
            campus: v.campus,
            tag: v.tag,
            description: v.description
        });
        var target = field('.p-desc');
        if (target.value.trim() && !confirm('已有描述，是否用 AI 文案覆盖？')) return;
        target.value = result.text;
        document.querySelector('.ai-state').textContent =
            (result.source === 'ai' ? '云端模型 ' + result.model : '本地模板降级') + ' 生成，可继续修改';
    } catch (error) {
        handleApiFailure(error);
    } finally {
        button.disabled = false;
        button.textContent = '✦ AI 帮我写描述';
    }
}

/* ------------------- 智能识标签 + 语义匹配预览 ------------------- */

var analyzeTimer = null;
var analyzeSeq = 0;

function aiSnapshot() {
    var v = readForm();
    return {
        name: v.name,
        cate: v.cate,
        cond: v.cond,
        price: v.price > 0 ? v.price : 0,
        tag: v.tag,
        description: v.description
    };
}

function renderAnalysis(result, payload) {
    var box = document.querySelector('.aa-box');
    if (!box) return;
    box.hidden = false;

    var transport = (result.similarity && result.similarity.transport === 'ai') ? '向量模型' : '本地算法';
    box.querySelector('.aa-source').textContent =
        (result.source === 'ai' ? '云端模型 ' + result.model : '本地语义降级') + ' · 相似度用 ' + transport;

    box.querySelector('.aa-summary').textContent = result.summary || '';

    var chips = box.querySelector('.aa-chips');
    var have = String(payload.tag || '').split(/[,，\s]+/).map(function (item) { return item.trim(); });
    var picked = (result.tags || []).filter(function (tag) { return have.indexOf(tag) < 0; });
    if (!picked.length) {
        chips.innerHTML = '<span class="aa-note">AI 提炼的关键词你都已经填了，可以直接提交。</span>';
    } else {
        chips.innerHTML = '<span class="aa-label">点一下加入标签：</span>' + picked.map(function (tag) {
            return '<button type="button" class="aa-chip" data-tag="' + escapeHtml(tag) + '">+ ' + escapeHtml(tag) + '</button>';
        }).join('');
    }

    var matchBox = box.querySelector('.aa-match');
    if (!result.matches || !result.matches.length) {
        matchBox.innerHTML = '<span class="aa-label">在售最接近：</span><span class="aa-note">库里暂时没有相近商品</span>';
    } else {
        matchBox.innerHTML = '<span class="aa-label">在售最接近：</span>' + result.matches.map(function (match) {
            return '<span class="aa-hit">' + escapeHtml(match.name) + ' · ' + match.score + '%</span>';
        }).join('');
    }
}

async function analyzeDescription(manual) {
    if (!App.user) {
        if (manual) notify('登录后才能用 AI 识标签，先去登录一下。', 'bad');
        return;
    }
    var payload = aiSnapshot();
    if (!payload.name && payload.description.length < 4) {
        if (manual) notify('先写物品名称或描述，AI 才有东西可读。', 'bad');
        return;
    }

    var seq = ++analyzeSeq;
    var button = document.querySelector('.p-analyze');
    if (button) {
        button.disabled = true;
        button.textContent = '分析中…';
    }
    try {
        var result = await api.aiAnalyze(payload);
        if (seq !== analyzeSeq) return; // 用户还在打字，丢掉过期结果
        renderAnalysis(result, payload);
    } catch (error) {
        if (seq === analyzeSeq) notify('AI 分析失败：' + (error.message || '请稍后再试'), 'bad');
    } finally {
        if (button) {
            button.disabled = false;
            button.textContent = '✦ 智能识标签';
        }
    }
}

function scheduleAnalyze(delay) {
    clearTimeout(analyzeTimer);
    analyzeTimer = setTimeout(function () { analyzeDescription(false); }, delay || 900);
}

function addTagFromChip(tag) {
    var input = field('.p-tag');
    var list = String(input.value || '').split(/[,，\s]+/).map(function (item) { return item.trim(); }).filter(Boolean);
    if (list.indexOf(tag) < 0) list.push(tag);
    input.value = list.slice(0, 6).join(',');
    touched.tag = true;
    validate();
}

/* ------------------------- 提交 ------------------------- */

async function submitPublish() {
    if (publishBusy) return;
    if (!App.readyDone) {
        notify('页面数据还在加载，请稍等一秒再点；一直这样请 Ctrl+F5 强刷。', 'bad');
        return;
    }
    if (!App.user) {
        notify('发布商品前请先使用 13 位学号登录，正在跳转…', 'bad');
        setTimeout(function () { location.href = 'login.html?next=publish.html'; }, 600);
        return;
    }
    var checked = validate(true);
    if (!checked.valid) {
        var firstKey = Object.keys(checked.errors)[0];
        var map = { name: '.p-name', price: '.p-price', oldPrice: '.p-old', location: '.p-location', deadline: '.p-deadline', tag: '.p-tag' };
        if (map[firstKey]) field(map[firstKey]).focus();
        notify('还差一点：' + checked.errors[firstKey], 'bad');
        return;
    }
    var v = checked.value;

    publishBusy = true;
    var button = field('.p-submit');
    button.disabled = true;
    button.textContent = '正在语义匹配…';
    notify('正在写入数据库并做语义匹配…', '');
    try {
        var result = await api.createGoods({
            name: v.name,
            cate: v.cate,
            price: v.price,
            oldPrice: v.oldPrice || v.price * 3,
            cond: v.cond,
            campus: v.campus,
            location: v.location,
            description: v.description,
            tag: v.tag,
            img: media.imgUrl || field('.p-img').value.trim() || defImg(v.cate),
            tradeDeadline: v.deadline
        });
        var score = result.match ? '，当前最佳求购语义相似度 ' + result.match.score + '%' : '';
        button.textContent = '已提交';
        notify('提交成功：已写入数据库，首页「全部二手商品」里能看到它（标着「审核中 · 仅自己可见」）。' +
            '管理员在「管理后台」点通过后，才会对所有人上架' + score + '。1 秒后回首页查看。', 'ok');
        setTimeout(function () { location.href = 'index.html'; }, 1200);
    } catch (error) {
        notify('提交失败：' + (error.message || '未知错误') + '（数据没有丢，可以直接再点一次）', 'bad');
        handleApiFailure(error);
    } finally {
        publishBusy = false;
        button.disabled = false;
        button.textContent = '提交发布';
    }
}

App.ready.then(function () {
    document.querySelector('.pub-count').textContent = db.stats.today || 0;

    // 日期控件最小值 = 当前时间（本地时区）
    var now = new Date();
    now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
    field('.p-deadline').min = now.toISOString().slice(0, 16);

    buildSuggestIndex();
    validate(false);

    field('.p-name').addEventListener('input', function () {
        touched.name = true;
        drawSuggest(this.value);
        validate();
    });
    field('.p-name').addEventListener('blur', function () {
        touched.name = true;
        validate();
        setTimeout(hideSuggest, 150);
    });
    field('.p-name').addEventListener('keydown', function (event) {
        if (event.key === 'Escape') hideSuggest();
    });

    var watched = {
        '.p-price': 'price',
        '.p-old': 'oldPrice',
        '.p-location': 'location',
        '.p-tag': 'tag',
        '.p-deadline': 'deadline'
    };
    Object.keys(watched).forEach(function (selector) {
        var key = watched[selector];
        field(selector).addEventListener('input', function () {
            touched[key] = true;
            validate();
        });
        field(selector).addEventListener('change', function () {
            touched[key] = true;
            validate();
        });
        field(selector).addEventListener('blur', function () {
            touched[key] = true;
            validate();
        });
    });

    field('.p-img-file').onchange = function () {
        var file = this.files && this.files[0];
        if (!file) return;
        uploadImage(file).catch(handleApiFailure);
    };
    field('.p-img-clear').onclick = clearImage;

    field('.p-ai').onclick = generateDescription;
    field('.p-analyze').onclick = function () { analyzeDescription(true); };

    // 描述边写边分析（防抖 900ms），名称改动也会带一次，保证 AI 拿到最新上下文
    field('.p-desc').addEventListener('input', function () { scheduleAnalyze(900); });
    field('.p-name').addEventListener('input', function () { scheduleAnalyze(1200); });

    App.readyDone = true;
    notify('', '');

    field('.p-submit').onclick = submitPublish;
    field('.p-draft').onclick = function () {
        notify('草稿只保存在当前页面，点「提交发布」才会真正写入数据库。', '');
    };
}).catch(function (error) {
    /**
     * 初始化失败时原先只有一个空 catch —— 结果就是页面上所有按钮全都没反应，
     * 而且用户看不到任何原因。这里改成显式提示 + 一键重试。
     */
    notify('页面初始化失败：' + (error && error.message ? error.message : '无法读取后端数据') + '，请点右侧按钮重试。', 'bad');
    var box = document.querySelector('.p-msg');
    if (box) {
        var retry = document.createElement('button');
        retry.type = 'button';
        retry.className = 'btn mini';
        retry.textContent = '重新加载';
        retry.onclick = function () { location.reload(); };
        box.appendChild(retry);
    }
});

/**
 * 兜底绑定：即使 App.ready 慢或被别的脚本打断，点击也能走到提交逻辑。
 * 用事件委托而不是给按钮挂 onclick —— 以后按钮被重新渲染也不会失效。
 */
document.addEventListener('click', function (event) {
    var target = event.target.closest ? event.target : null;
    if (!target) return;

    var publishBtn = target.closest('[data-act="publish"]');
    if (publishBtn) {
        event.preventDefault();
        submitPublish();
        return;
    }

    var analyzeBtn = target.closest('[data-act="analyze"]');
    if (analyzeBtn) {
        event.preventDefault();
        analyzeDescription(true);
        return;
    }

    // AI 提炼出来的标签，点一下加进标签输入框
    var chip = target.closest('.aa-chip');
    if (chip) {
        event.preventDefault();
        addTagFromChip(chip.getAttribute('data-tag'));
    }
});

// 未捕获异常也别「静默失败」，直接显示在页面上，方便当场排查
window.addEventListener('error', function (event) {
    if (event && event.message) notify('页面脚本报错：' + event.message, 'bad');
});

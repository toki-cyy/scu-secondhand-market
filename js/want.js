var wantTable;
var wantKey = '';

/* ------------------------- 列表渲染 ------------------------- */

function tagCell(tag) {
    return String(tag || '').split(',').filter(Boolean).map(function (item) {
        return '<span class="tags">' + escapeHtml(item.trim()) + '</span>';
    }).join('');
}

function canDeleteWant(want) {
    return App.user && (App.user.role === 'admin' || want.userId === App.user.id);
}

function drawWants() {
    clearRows(wantTable);
    var list = db.wants.filter(function (want) {
        return !wantKey || (want.name + want.tag + want.user).toLowerCase().indexOf(wantKey) >= 0;
    });
    for (var j = 0; j < list.length; j++) {
        var w = list[j];
        var tr = document.createElement('tr');
        var state = w.state === '匹配中'
            ? '<td>匹配中</td>'
            : '<td class="state-on">' + escapeHtml(w.state) + '</td>';
        /**
         * 这一列站在"看到这条求购的人"的角度：
         * 求购帖是买家发的，所以按钮是「我有这件」——卖家点进去私信买家，形成反向成交。
         * 自己发的求购显示「我的求购」，不给"联系自己"的按钮。
         */
        var mine = App.user && w.userId === App.user.id;
        var act;
        if (w.state === '匹配中') {
            act = '<button class="btn mini" data-act="urge" data-want="' + w.id + '">催一下</button>';
        } else if (!w.userId) {
            act = '<button class="btn mini" disabled title="平台示例数据，没有关联账号">我有这件</button>';
        } else if (mine) {
            act = '<span class="want-mine">我的求购</span>';
        } else {
            act = '<button class="btn mini go" data-act="contact" data-want="' + w.id + '">我有这件</button>';
        }
        if (canDeleteWant(w)) {
            act += '<button class="btn mini danger" onclick="delWant(' + w.id + ')">删除</button>';
        }
        tr.innerHTML = '<td>' + escapeHtml(w.name) + '</td>' +
            '<td>¥' + money(w.budget) + '</td>' +
            '<td>' + tagCell(w.tag) + '</td>' +
            '<td>' + escapeHtml(w.user) + '</td>' +
            '<td>' + escapeHtml(w.time) + '</td>' +
            state +
            '<td>' + act + '</td>';
        rowsBox(wantTable).appendChild(tr);
    }
    if (!list.length) {
        rowsBox(wantTable).insertAdjacentHTML('beforeend', '<tr><td colspan="7" class="empty">暂时没有符合条件的求购需求</td></tr>');
    }
    document.querySelectorAll('.tit .more').forEach(function (more) {
        more.textContent = '共 ' + db.wants.length + ' 条需求';
    });
    document.querySelectorAll('.want-count').forEach(function (node) {
        node.textContent = db.wants.length;
    });
}

async function delWant(id) {
    if (!confirm('确定删除这条求购需求吗？')) return;
    try {
        await api.deleteWant(id);
        db.wants = db.wants.filter(function (want) { return want.id !== id; });
        drawWants();
    } catch (error) {
        handleApiFailure(error);
    }
}

/* ------------------------- 表单增强（JS 只是增强，不接管提交） ------------------------- */

var form, nameInput, budgetInput, tagInput;

function fieldHint(input, message, ok) {
    var scope = input.closest('.field') || input.parentNode;
    var hint = scope.querySelector('.fhint');
    if (!hint) return;
    hint.textContent = message || '';
    hint.className = 'fhint' + (message ? (ok ? ' ok' : ' bad') : '');
    input.classList.toggle('bad', !!message && !ok);
    input.classList.toggle('ok', !!message && !!ok);
}

function readForm() {
    return {
        name: nameInput.value.trim(),
        budget: Number(budgetInput.value),
        tag: tagInput.value.trim()
    };
}

function validate(showAll) {
    var value = readForm();
    var errors = {};
    if (!value.name) {
        errors.name = '请填写想要求购的物品';
    } else if (value.name.length < 2) {
        errors.name = '物品名称至少 2 个字';
    }
    if (!(value.budget > 0)) {
        errors.budget = '预算要填一个大于 0 的数字';
    } else if (value.budget > 20000) {
        errors.budget = '校园二手超出 2 万元不太合理，请核对';
    }
    if (!value.tag) {
        errors.tag = '请补一句描述或标签，AI 靠它做语义匹配';
    }
    if (showAll) {
        fieldHint(nameInput, errors.name || '', false);
        fieldHint(budgetInput, errors.budget || '', false);
        fieldHint(tagInput, errors.tag || '', false);
        if (!errors.name && value.name) fieldHint(nameInput, '名称没问题', true);
        if (!errors.budget && value.budget) fieldHint(budgetInput, '价格合理', true);
        if (!errors.tag && value.tag) fieldHint(tagInput, '描述已填写', true);
    }
    return { valid: Object.keys(errors).length === 0, errors: errors, value: value };
}

/**
 * 名称联想：把在售商品名 + 历史求购名做成索引，
 * 输入 1 个字以上就给出最多 6 条候选，点一下直接回填。
 */
function buildSuggestIndex() {
    var seen = {};
    var list = [];
    (db.goods || []).concat(db.wants || []).forEach(function (item) {
        var text = String(item.name || '').trim();
        if (!text || seen[text]) return;
        seen[text] = true;
        list.push({ name: text, tag: item.tag || '' });
    });
    return list;
}

function setupSuggest() {
    var index = buildSuggestIndex();
    var box = form.querySelector('.suggest');
    var active = -1;

    function hide() {
        box.hidden = true;
        box.innerHTML = '';
        active = -1;
    }

    function paint(items) {
        if (!items.length) return hide();
        box.innerHTML = items.map(function (item, i) {
            return '<div class="suggest-item" data-i="' + i + '">' +
                '<span>' + escapeHtml(item.name) + '</span>' +
                '<em>' + escapeHtml(String(item.tag || '').split(',').slice(0, 2).join(' · ')) + '</em>' +
                '</div>';
        }).join('');
        box.hidden = false;
        box.querySelectorAll('.suggest-item').forEach(function (row) {
            row.onclick = function () {
                nameInput.value = items[Number(row.dataset.i)].name;
                if (!tagInput.value) tagInput.value = items[Number(row.dataset.i)].tag;
                hide();
                validate(true);
            };
        });
    }

    nameInput.addEventListener('input', function () {
        var key = nameInput.value.trim().toLowerCase();
        if (!key) return hide();
        var hits = index.filter(function (item) {
            return item.name.toLowerCase().indexOf(key) >= 0;
        }).slice(0, 6);
        paint(hits);
    });

    nameInput.addEventListener('keydown', function (event) {
        var rows = box.querySelectorAll('.suggest-item');
        if (box.hidden || !rows.length) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            active += event.key === 'ArrowDown' ? 1 : -1;
            if (active < 0) active = rows.length - 1;
            if (active >= rows.length) active = 0;
            rows.forEach(function (row, i) { row.classList.toggle('on', i === active); });
        } else if (event.key === 'Enter' && active >= 0) {
            event.preventDefault();
            rows[active].click();
        } else if (event.key === 'Escape') {
            hide();
        }
    });

    document.addEventListener('click', function (event) {
        if (!form.querySelector('.suggest-wrap').contains(event.target)) hide();
    });
}

function setupLiveValidate() {
    var touched = { name: false, budget: false, tag: false };

    function check(key, input) {
        touched[key] = true;
        var value = readForm();
        var message = '';
        var ok = true;
        if (key === 'name') {
            if (!value.name) { message = '请填写想要求购的物品'; ok = false; }
            else if (value.name.length < 2) { message = '物品名称至少 2 个字'; ok = false; }
            else message = '名称没问题';
        }
        if (key === 'budget') {
            if (!(value.budget > 0)) { message = '预算要填一个大于 0 的数字'; ok = false; }
            else if (value.budget > 20000) { message = '校园二手超出 2 万元不太合理，请核对'; ok = false; }
            else message = '预算 ¥' + value.budget + '，可以';
        }
        if (key === 'tag') {
            if (!value.tag) { message = '请补一句描述或标签，AI 靠它做语义匹配'; ok = false; }
            else message = '共 ' + value.tag.length + ' 字，语义匹配可用';
        }
        fieldHint(input, message, ok);
    }

    nameInput.addEventListener('blur', function () { if (nameInput.value) check('name', nameInput); });
    budgetInput.addEventListener('blur', function () { if (budgetInput.value) check('budget', budgetInput); });
    tagInput.addEventListener('blur', function () { if (tagInput.value) check('tag', tagInput); });

    nameInput.addEventListener('input', function () {
        if (touched.name && nameInput.value) check('name', nameInput);
    });
    budgetInput.addEventListener('input', function () {
        if (touched.budget && budgetInput.value) check('budget', budgetInput);
    });
}

/**
 * 关键点：这是唯一一处拦截提交的地方。
 * 校验不通过 → preventDefault 留在本页并标红；
 * 校验通过 → 什么都不做，让浏览器原生提交（这样 DevTools 里才是 FORM 报文）。
 */
function setupSubmitGuard() {
    form.addEventListener('submit', function (event) {
        var checked = validate(true);
        if (!checked.valid) {
            event.preventDefault();
            var first = Object.keys(checked.errors)[0];
            var map = { name: nameInput, budget: budgetInput, tag: tagInput };
            if (map[first]) map[first].focus();
            return;
        }
        var button = form.querySelector('.w-save');
        button.disabled = true;
        button.textContent = '正在提交…';
    });
}

/* ------------------------- 服务端跳回后的提示 ------------------------- */

function showFlash(params) {
    var box = document.querySelector('.form-msg');
    var error = params.get('formError');
    var posted = params.get('posted');
    if (error) {
        box.className = 'form-msg bad';
        box.textContent = error;
        box.hidden = false;
    } else if (posted) {
        var matched = Number(params.get('matched') || 0);
        box.className = 'form-msg ok';
        box.textContent = '求购已写入数据库' + (matched ? '，AI 匹配到 ' + matched + ' 件在售商品' : '，正在等待匹配');
        box.hidden = false;
    }
}

App.ready.then(function () {
    wantTable = document.querySelector('.want-table');
    drawWants();

    form = document.querySelector('.want-form');
    nameInput = form.querySelector('.w-name');
    budgetInput = form.querySelector('.w-budget');
    tagInput = form.querySelector('.w-tag');

    var params = new URLSearchParams(location.search);
    // 服务端带回来的旧输入（校验失败时不让用户重填）
    if (params.get('formName')) nameInput.value = params.get('formName');
    if (params.get('formTag')) tagInput.value = params.get('formTag');
    showFlash(params);
    if (params.get('posted') || params.get('formError')) {
        // 去掉查询串，避免刷新页面时重复弹提示
        history.replaceState(null, '', location.pathname);
    }

    setupSuggest();
    setupLiveValidate();
    setupSubmitGuard();

    form.querySelector('.w-go').onclick = function () {
        location.href = 'index.html';
    };
}).catch(function (error) {
    console.error('[want] 初始化失败', error);
});

/* ------------------------- 表格操作（事件委托，避免内联 onclick 被拦截） ------------------------- */

function wantById(id) {
    return db.wants.find(function (w) { return w.id === Number(id); });
}

/** 「我有这件」：带上求购者账号与物品名跳到私信页，由 chat.js 打开「我 ↔ 这个人」的会话 */
function contactSeller(wantId) {
    var w = wantById(wantId);
    if (!w) return;
    if (!App.user) {
        location.href = 'login.html?next=' + encodeURIComponent('want.html');
        return;
    }
    if (w.userId === App.user.id) {
        alert('这是你自己发布的求购，不用私信自己。');
        return;
    }
    var query = 'peer=' + w.userId +
        '&name=' + encodeURIComponent(w.user || '同学') +
        '&topic=' + encodeURIComponent(w.name) +
        '&from=want';
    location.href = 'chat.html?' + query;
}

document.addEventListener('click', function (event) {
    var btn = event.target.closest ? event.target.closest('[data-act]') : null;
    if (!btn || !wantTable || !wantTable.contains(btn)) return;
    var act = btn.getAttribute('data-act');
    if (act === 'contact') contactSeller(btn.getAttribute('data-want'));
    if (act === 'urge') alert('已提醒系统优先匹配这件求购');
});

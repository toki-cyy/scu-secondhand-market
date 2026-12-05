var checkTable;
var adminSearchKey = '';

function pendingList() {
    return db.goods.filter(function (goods) {
        if (goods.status !== '待审核') return false;
        if (!adminSearchKey) return true;
        return (goods.name + goods.tag + goods.seller).toLowerCase().indexOf(adminSearchKey) >= 0;
    });
}

function tagCell(tag) {
    return String(tag || '').split(',').filter(Boolean).map(function (item) {
        return '<span class="tags">' + escapeHtml(item.trim()) + '</span>';
    }).join('');
}

function drawCheck() {
    clearRows(checkTable);
    var list = pendingList();
    for (var j = 0; j < list.length; j++) {
        var g = list[j];
        var tr = document.createElement('tr');
        tr.innerHTML = '<td><img class="thumb" src="' + escapeHtml(g.img) + '" alt="' + escapeHtml(g.name) + '"></td>' +
            '<td><span class="name">' + escapeHtml(g.name) + '</span><span class="sub">' +
            escapeHtml(g.cond) + ' · 售价 ¥' + money(g.price) + '</span></td>' +
            '<td><span class="name">' + escapeHtml(g.seller) + '</span><span class="sub">' +
            escapeHtml(g.campus) + ' · ' + escapeHtml(g.dorm) + '</span></td>' +
            '<td>' + escapeHtml(g.cate) + '</td>' +
            '<td>' + tagCell(g.tag) + '</td>' +
            '<td>' + escapeHtml(g.time) + '</td>' +
            '<td><button class="btn mini go" onclick="pass(' + g.id + ')">通过</button>' +
            '<button class="btn mini danger" onclick="reject(' + g.id + ')">驳回</button></td>';
        rowsBox(checkTable).appendChild(tr);
    }
    if (!list.length) {
        rowsBox(checkTable).insertAdjacentHTML('beforeend',
            '<tr><td colspan="7" class="empty">没有待审核的商品，全部处理完了</td></tr>');
    }
    document.querySelector('.a-count').textContent = pendingList().length;
}

async function pass(id) {
    try {
        var result = await api.approveGoods(id);
        var local = db.goods.find(function (goods) { return goods.id === id; });
        if (local) {
            local.status = result.goods.status;
        }
        drawCheck();
        alert('已通过审核，商品已进入在售和语义匹配池');
    } catch (error) {
        handleApiFailure(error);
    }
}

async function reject(id) {
    if (!confirm('确定驳回并删除这条待审核商品吗？')) return;
    try {
        await api.rejectGoods(id);
        db.goods = db.goods.filter(function (goods) { return goods.id !== id; });
        drawCheck();
    } catch (error) {
        handleApiFailure(error);
    }
}

App.ready.then(function () {
    if (!App.user || App.user.role !== 'admin') return;
    checkTable = document.querySelector('.check-table');
    drawCheck();
    document.querySelector('.a-search').onclick = function () {
        adminSearchKey = document.querySelector('.a-key').value.trim().toLowerCase();
        drawCheck();
    };
    document.querySelector('.a-key').onkeyup = function (event) {
        if (event.key === 'Enter') document.querySelector('.a-search').onclick();
    };
}).catch(function () {});

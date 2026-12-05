var tagTable;
var tagKey = '';

function tagList() {
    return db.tags.filter(function (tag) {
        return !tagKey || (tag.name + tag.cate).toLowerCase().indexOf(tagKey) >= 0;
    });
}

function drawTags() {
    clearRows(tagTable);
    var list = tagList();
    for (var j = 0; j < list.length; j++) {
        var t = list[j];
        var tr = document.createElement('tr');
        var state = t.on ? '<td class="state-on">启用中</td>' : '<td class="state-off">已停用</td>';
        var sw = t.on ? '停用' : '启用';
        tr.innerHTML = '<td>' + escapeHtml(t.name) + '</td>' +
            '<td>' + escapeHtml(t.cate) + '</td>' +
            '<td><span class="wbar"><i style="width:' + t.weight + '%"></i></span>' + t.weight + '</td>' +
            '<td>' + money(t.use) + '</td>' +
            '<td>' + t.week + '</td>' +
            state +
            '<td><button class="btn mini" onclick="toggleTag(' + t.id + ')">' + sw + '</button>' +
            '<button class="btn mini" onclick="editTag(' + t.id + ')">编辑</button>' +
            '<button class="btn mini danger" onclick="delTag(' + t.id + ')">删除</button></td>';
        rowsBox(tagTable).appendChild(tr);
    }
    if (!list.length) {
        rowsBox(tagTable).insertAdjacentHTML('beforeend', '<tr><td colspan="7">没有符合条件的标签</td></tr>');
    }
    document.querySelector('.t-count').textContent = db.tags.length;
}

async function addTag() {
    var name = document.querySelector('.t-name').value.trim();
    var weight = Number(document.querySelector('.t-weight').value) || 70;
    if (!name) return alert('请输入标签名称');
    try {
        var result = await api.addTag({
            name: name,
            cate: document.querySelector('.t-cate').value,
            weight: weight
        });
        db.tags.push(result.tag);
        document.querySelector('.t-name').value = '';
        document.querySelector('.t-weight').value = '';
        drawTags();
        alert('标签「' + name + '」已写入数据库');
    } catch (error) {
        handleApiFailure(error);
    }
}

async function toggleTag(id) {
    var tag = db.tags.find(function (item) { return item.id === id; });
    if (!tag) return;
    try {
        var result = await api.updateTag(id, { enabled: !Boolean(tag.on) });
        Object.assign(tag, result.tag);
        drawTags();
    } catch (error) {
        handleApiFailure(error);
    }
}

async function editTag(id) {
    var tag = db.tags.find(function (item) { return item.id === id; });
    if (!tag) return;
    var value = prompt('修改标签「' + tag.name + '」的匹配权重（1～100）', tag.weight);
    if (value === null) return;
    var weight = Number(value);
    if (!(weight >= 1 && weight <= 100)) return alert('权重需在 1～100 之间');
    try {
        var result = await api.updateTag(id, { weight: weight });
        Object.assign(tag, result.tag);
        drawTags();
    } catch (error) {
        handleApiFailure(error);
    }
}

async function delTag(id) {
    if (!confirm('删除后该标签不再参与辅助匹配，确定删除？')) return;
    try {
        await api.deleteTag(id);
        db.tags = db.tags.filter(function (tag) { return tag.id !== id; });
        drawTags();
    } catch (error) {
        handleApiFailure(error);
    }
}

App.ready.then(function () {
    if (!App.user || App.user.role !== 'admin') return;
    tagTable = document.querySelector('.tag-table');
    drawTags();
    document.querySelector('.t-add').onclick = addTag;
    document.querySelector('.t-search').onclick = function () {
        tagKey = document.querySelector('.t-key').value.trim().toLowerCase();
        drawTags();
    };
}).catch(function () {});

function countBy(status) {
    return db.goods.filter(function (goods) { return goods.status === status; }).length;
}

function drawCards() {
    document.querySelector('.s1').innerHTML = money(db.stats.onSale || countBy('在售')) + '<i>件</i>';
    document.querySelector('.s2').innerHTML = money(db.stats.pending || countBy('待审核')) + '<i>件</i>';
    document.querySelector('.s3').innerHTML = money(db.stats.wants || db.wants.length) + '<i>条</i>';
    document.querySelector('.s4').innerHTML = money(db.stats.tags || db.tags.length) + '<i>个</i>';
    document.querySelector('.s5').innerHTML = money(db.stats.users || 1) + '<i>人</i>';
    document.querySelector('.s6').innerHTML = money(db.stats.today || 0) + '<i>件</i>';
}

function drawCate() {
    var box = document.querySelector('.rank-lines');
    var cats = db.categories;
    var all = db.goods.filter(function (goods) { return goods.status === '在售'; });
    var counts = cats.map(function (cate) {
        return all.filter(function (goods) { return goods.cate === cate; }).length;
    });
    var max = Math.max.apply(null, counts.concat([1]));
    box.innerHTML = cats.map(function (cate, index) {
        var num = counts[index];
        var pct = all.length ? Math.round(num / all.length * 100) : 0;
        return '<div class="line"><span class="name">' + escapeHtml(cate) + '</span>' +
            '<div class="bar"><i style="width:' + Math.round(num / max * 88) + '%"></i></div>' +
            '<span class="num">' + num + ' 件 · ' + pct + '%</span></div>';
    }).join('');
}

function drawRank() {
    var table = document.querySelector('.stat-table');
    clearRows(table);
    var list = db.goods.filter(function (goods) { return goods.status === '在售'; }).sort(function (a, b) {
        return b.view - a.view;
    });
    list.slice(0, 8).forEach(function (goods, index) {
        var tr = document.createElement('tr');
        tr.innerHTML = '<td>' + (index + 1) + '</td>' +
            '<td>' + escapeHtml(goods.name) + '</td>' +
            '<td>' + escapeHtml(goods.cate) + '</td>' +
            '<td>¥' + money(goods.price) + '</td>' +
            '<td>' + escapeHtml(goods.time) + '</td>' +
            '<td>' + escapeHtml(goods.campus) + ' · ' + escapeHtml(goods.dorm) + '</td>';
        rowsBox(table).appendChild(tr);
    });
}

App.ready.then(function () {
    if (!App.user || App.user.role !== 'admin') return;
    drawCards();
    drawCate();
    drawRank();
}).catch(function () {});

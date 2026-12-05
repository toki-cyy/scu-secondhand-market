/**
 * 13 位学号输入提示
 * ------------------------------------------------------------
 * 需求：每敲一个数字就告诉用户"还差几位"。
 * 实现：不侵入原有表单逻辑，只更新输入框下面那行提示文案；
 *      顺带过滤非数字（手机号键盘常带空格/横线）。
 * 适配：.lg-id（登录/注册）、.reset-id（找回密码）、[data-id-count]。
 */
(function () {
    var TOTAL = 13;

    function attach(input) {
        if (!input || input.dataset.idCountReady === '1') return;
        input.dataset.idCountReady = '1';

        // 登录页输入框后面已经有一行 .field-hint，复用它；
        // 别的情况才新建一个 .id-count（避免两行叠在一起）。
        var next = input.nextElementSibling;
        var reuse = next && next.classList && next.classList.contains('field-hint');
        var hint = reuse ? next : document.createElement('div');
        var baseClass = reuse ? 'field-hint' : 'id-count';
        if (!reuse) input.insertAdjacentElement('afterend', hint);

        function render() {
            var digits = String(input.value || '').replace(/\D/g, '').slice(0, TOTAL);
            if (digits !== input.value) input.value = digits;

            var typed = digits.length;
            var left = TOTAL - typed;
            if (typed === 0) {
                hint.className = baseClass;
                hint.textContent = '学号共 ' + TOTAL + ' 位，已输入 0 位';
                return;
            }
            if (left > 0) {
                hint.className = baseClass;
                hint.textContent = '已输入 ' + typed + ' / ' + TOTAL + ' 位，还差 ' + left + ' 位';
                return;
            }
            hint.className = baseClass + ' ok';
            hint.textContent = '✓ 13 位学号已填满';
        }

        input.addEventListener('input', render);
        input.addEventListener('paste', function () {
            // 粘贴时 input 事件里读到的还是旧值，延后一帧再渲染
            setTimeout(render, 0);
        });
        render();
    }

    function boot() {
        document.querySelectorAll('.lg-id, .reset-id, [data-id-count]').forEach(attach);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot);
    } else {
        boot();
    }
    window.addEventListener('load', boot);
})();

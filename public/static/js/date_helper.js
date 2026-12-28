
(function (global) {
  function ruPlural(n, forms) {

    n = Math.abs(n) % 100;
    const n1 = n % 10;
    if (n > 10 && n < 20) return forms[2];
    if (n1 > 1 && n1 < 5) return forms[1];
    if (n1 === 1) return forms[0];
    return forms[2];
  }

  function pad(n) {
    return n < 10 ? '0' + n : '' + n;
  }

  function formatFullDate(d) {
    return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ' ' + pad(d.getDate()) + '.' + pad(d.getMonth() + 1) + '.' + d.getFullYear();
  }

  const DateUtils = {
    formatDateRelativeRu: function (tsSeconds) {
      if (tsSeconds === null || typeof tsSeconds === 'undefined') return { text: '', title: '' };
      let n = Number(tsSeconds);
      if (Number.isNaN(n)) {
        const m = ('' + tsSeconds).match(/\d+/);
        if (!m) return { text: '', title: '' };
        n = Number(m[0]);
      }

      if (n > 1e12) n = Math.floor(n / 1000);
      if (!Number.isFinite(n) || n <= 0) return { text: '', title: '' };

      const d = new Date(n * 1000);
      if (Number.isNaN(d.getTime())) return { text: '', title: '' };

      const now = new Date();
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const targetDayStart = new Date(d.getFullYear(), d.getMonth(), d.getDate());

      const dayDiff = Math.round((startOfToday - targetDayStart) / (1000 * 60 * 60 * 24));

      const timePart = pad(d.getHours()) + ':' + pad(d.getMinutes());
      const title = formatFullDate(d);


      if (dayDiff < 0) {
        const nd = Math.abs(dayDiff);
        if (nd === 0) return { text: 'сегодня в ' + timePart, title: title };
        if (nd === 1) return { text: 'завтра в ' + timePart, title: title };
        if (nd < 7) return { text: 'через ' + nd + ' ' + ruPlural(nd, ['день', 'дня', 'дней']), title: title };
        if (nd < 30) {
          const weeks = Math.round(nd / 7);
          return { text: 'через ' + weeks + ' ' + ruPlural(weeks, ['неделю', 'недели', 'недель']), title: title };
        }
        const monthsF = Math.round(nd / 30);
        return { text: 'через ' + monthsF + ' ' + ruPlural(monthsF, ['месяц', 'месяца', 'месяцев']), title: title };
      }

      if (dayDiff === 0) return { text: 'сегодня в ' + timePart, title: title };
      if (dayDiff === 1) return { text: 'вчера в ' + timePart, title: title };
      if (dayDiff > 1 && dayDiff < 7) {
        return { text: dayDiff + ' ' + ruPlural(dayDiff, ['день', 'дня', 'дней']) + ' назад', title: title };
      }
      if (dayDiff >= 7 && dayDiff < 30) {
        const weeks = Math.round(dayDiff / 7);
        if (weeks <= 1) return { text: 'неделю назад', title: title };
        return { text: weeks + ' ' + ruPlural(weeks, ['неделю', 'недели', 'недель']) + ' назад', title: title };
      }
      if (dayDiff < 365) {
        const months = Math.round(dayDiff / 30);
        if (months <= 1) return { text: 'месяц назад', title: title };
        return { text: months + ' ' + ruPlural(months, ['месяц', 'месяца', 'месяцев']) + ' назад', title: title };
      }
      const years = Math.round(dayDiff / 365);
      return { text: years + ' ' + ruPlural(years, ['год', 'года', 'лет']) + ' назад', title: title };
    }
  };
  global.DateUtils = DateUtils;
})(window);

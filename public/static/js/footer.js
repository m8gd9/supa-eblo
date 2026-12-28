
document.addEventListener('DOMContentLoaded', function () {
    try {
        const footer = document.querySelector('.footer');
        if (!footer) return;
        const observer = new IntersectionObserver(entries => {
            entries.forEach(entry => {
                if (entry.isIntersecting) footer.classList.add('visible');
            });
        }, { threshold: 0.2 });
        observer.observe(footer);
    } catch (e) {

        console.error('footer observer init failed', e);
    }
});

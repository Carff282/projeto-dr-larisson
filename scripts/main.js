document.addEventListener('DOMContentLoaded', () => {
  const navToggle = document.querySelector('.nav-toggle');
  const navList = document.querySelector('.nav-list');

  function closeMenu() {
    if (!navToggle || !navList) return;
    navToggle.setAttribute('aria-expanded', 'false');
    const menuLabel = navToggle.querySelector('.sr-only');
    if (menuLabel) menuLabel.textContent = 'Abrir menu';
    navList.classList.remove('active');
    document.body.classList.remove('no-scroll');
  }

  if (navToggle && navList) {
    navToggle.addEventListener('click', () => {
      const expanded = navToggle.getAttribute('aria-expanded') === 'true';
      navToggle.setAttribute('aria-expanded', String(!expanded));
      const menuLabel = navToggle.querySelector('.sr-only');
      if (menuLabel) menuLabel.textContent = expanded ? 'Abrir menu' : 'Fechar menu';
      navList.classList.toggle('active', !expanded);
      document.body.classList.toggle('no-scroll', !expanded);
    });

    navList.querySelectorAll('a').forEach(link => {
      link.addEventListener('click', closeMenu);
    });

    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') closeMenu();
    });
  }

  const carouselTrack = document.querySelector('.carousel-track');
  const carousel = document.querySelector('.testimonial-carousel');
  const testimonials = carouselTrack ? Array.from(carouselTrack.children) : [];
  const previousButton = document.querySelector('.carousel-control.prev');
  const nextButton = document.querySelector('.carousel-control.next');
  let currentIndex = 0;

  if (carouselTrack && testimonials.length && previousButton && nextButton) {
    const updateCarousel = () => {
      carouselTrack.style.transform = `translateX(-${currentIndex * 100}%)`;
      testimonials.forEach((item, index) => {
        item.setAttribute('aria-hidden', String(index !== currentIndex));
      });
    };

    previousButton.addEventListener('click', () => {
      currentIndex = (currentIndex - 1 + testimonials.length) % testimonials.length;
      updateCarousel();
    });

    nextButton.addEventListener('click', () => {
      currentIndex = (currentIndex + 1) % testimonials.length;
      updateCarousel();
    });

    let touchStartX = null;
    carouselTrack.addEventListener('touchstart', event => {
      touchStartX = event.changedTouches[0].clientX;
    }, { passive: true });

    carouselTrack.addEventListener('touchend', event => {
      if (touchStartX === null) return;
      const delta = event.changedTouches[0].clientX - touchStartX;
      touchStartX = null;
      if (Math.abs(delta) < 45) return;
      currentIndex = (currentIndex + (delta < 0 ? 1 : -1) + testimonials.length) % testimonials.length;
      updateCarousel();
    }, { passive: true });

    updateCarousel();
  } else if (carousel) {
    carousel.hidden = true;
  }

  const year = document.getElementById('ano-atual');
  if (year) year.textContent = String(new Date().getFullYear());

  const revealTargets = document.querySelectorAll(
    '.section-header, .card-mito, .card-via, .timeline-step, .pricing-card, .testimonial, .references, .login-container, .contact-cta, .contact-info'
  );
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if ('IntersectionObserver' in window && !reduceMotion) {
    const observer = new IntersectionObserver((entries, currentObserver) => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('fade-in-up');
        currentObserver.unobserve(entry.target);
      });
    }, { threshold: 0.1 });

    revealTargets.forEach(target => observer.observe(target));
  }

  const whatsappFloat = document.querySelector('.whatsapp-float');
  if (whatsappFloat) {
    let lastScrollTop = window.scrollY;
    window.addEventListener('scroll', () => {
      const scrollTop = Math.max(0, window.scrollY);
      const scrollingDown = scrollTop > lastScrollTop && scrollTop > 240;
      whatsappFloat.classList.toggle('hidden', scrollingDown);
      lastScrollTop = scrollTop;
    }, { passive: true });
  }

});

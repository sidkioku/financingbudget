// Zentrale Konfiguration für Werbung (AdSense), Affiliate-Links & Pro-Version (Werbefrei)
// Trage hier deine echten IDs und Partner-URLs ein, sobald die jeweiligen Konten freigeschaltet sind.

window.FINANZPLAN_MONETIZATION = {
  // Option A: Google AdSense (wird NUR geladen, wenn der Nutzer im Cookie-Banner "Werbung" akzeptiert UND kein Pro-Abo aktiv ist)
  adsense: {
    enabled: false,
    clientId: 'ca-pub-XXXXXXXXXXXXXXXX',
    slotId: '0000000000'
  },

  // Günstige Pro-Version zum Deaktivieren der Werbung (z.B. Stripe Payment Link)
  pro: {
    monthlyPrice: '1,99 €',
    yearlyPrice: '14,99 €',
    checkoutUrlMonthly: '', // z.B. https://buy.stripe.com/...
    checkoutUrlYearly: '',  // z.B. https://buy.stripe.com/...
    storageKey: 'finanzplan_pro_v1'
  },

  // Option B: Affiliate-Empfehlungen (bitte immer mit *Werbung / Affiliate-Link kennzeichnen)
  affiliates: [
    {
      id: 'aff-giro',
      badge: '1. Gehaltskonto',
      title: 'Kostenloses Girokonto finden*',
      desc: 'Ideal als zentrales Eingangs- und Fixkostenkonto mit Lastschriften und Daueraufträgen.',
      cta: 'Zum Girokonto-Vergleich',
      url: '' // Affiliate-Link eintragen (z.B. via financeAds / FinanceQuality / CHECK24)
    },
    {
      id: 'aff-spend',
      badge: '2. Ausgabenkonto',
      title: 'Alltagskonto & Karte*',
      desc: 'Getrenntes Konto für Apple Pay und variable Monatsausgaben – volle Budgetkontrolle.',
      cta: 'Konten vergleichen',
      url: '' // Affiliate-Link eintragen (z.B. C24 / N26 / Revolut / Bankvergleich)
    },
    {
      id: 'aff-depot',
      badge: '3. Sparen & Depot',
      title: 'Tagesgeld & ETF-Depot*',
      desc: 'Monatlichen Überschuss und Jahres-Rücklagen automatisch verzinst anlegen.',
      cta: 'Depots vergleichen',
      url: '' // Affiliate-Link eintragen (z.B. Scalable / ING / Trade Republic / Smartbroker+)
    }
  ]
};

(function initConsentAndAds() {
  const CONSENT_KEY = 'finanzplan_consent_v1';
  let adsScriptLoaded = false;

  function loadConsent() {
    try {
      const raw = localStorage.getItem(CONSENT_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return {
        necessary: true,
        ads: Boolean(parsed.ads),
        analytics: Boolean(parsed.analytics),
        updatedAt: Number(parsed.updatedAt) || 0
      };
    } catch {
      return null;
    }
  }

  function saveConsent(consent) {
    const clean = {
      necessary: true,
      ads: Boolean(consent.ads),
      analytics: Boolean(consent.analytics),
      updatedAt: Date.now()
    };
    localStorage.setItem(CONSENT_KEY, JSON.stringify(clean));
    window.dispatchEvent(new CustomEvent('finanzplan-consent-changed', { detail: clean }));
    applyAdState(clean);
    return clean;
  }

  function isProActive() {
    try {
      const key = window.FINANZPLAN_MONETIZATION.pro.storageKey;
      const raw = localStorage.getItem(key);
      if (!raw) return false;
      const parsed = JSON.parse(raw);
      return Boolean(parsed && parsed.active === true);
    } catch {
      return false;
    }
  }

  function isAdSenseConfigured() {
    const cfg = window.FINANZPLAN_MONETIZATION.adsense;
    return Boolean(
      cfg &&
      cfg.enabled &&
      cfg.clientId &&
      !cfg.clientId.includes('XXXX') &&
      cfg.slotId &&
      cfg.slotId !== '0000000000'
    );
  }

  function loadAdSenseScript() {
    if (adsScriptLoaded || !isAdSenseConfigured()) return;
    adsScriptLoaded = true;
    const cfg = window.FINANZPLAN_MONETIZATION.adsense;
    const script = document.createElement('script');
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(cfg.clientId)}`;
    document.head.appendChild(script);
  }

  function applyAdState(consent = loadConsent()) {
    const adSlot = document.getElementById('appAdSlot');
    const proBadge = document.getElementById('proStatusBadge');
    const isPro = isProActive();

    if (proBadge) {
      proBadge.hidden = !isPro;
    }

    if (!adSlot) return;

    if (isPro) {
      adSlot.hidden = true;
      return;
    }

    const adsAllowed = Boolean(consent && consent.ads);
    if (isAdSenseConfigured() && adsAllowed) {
      loadAdSenseScript();
      adSlot.hidden = false;
      const cfg = window.FINANZPLAN_MONETIZATION.adsense;
      if (!adSlot.dataset.adsbygoogleInit) {
        adSlot.dataset.adsbygoogleInit = '1';
        adSlot.innerHTML = `<ins class="adsbygoogle" style="display:block" data-ad-client="${cfg.clientId}" data-ad-slot="${cfg.slotId}" data-ad-format="auto" data-full-width-responsive="true"></ins>`;
        try {
          (window.adsbygoogle = window.adsbygoogle || []).push({});
        } catch {
          // AdSense not ready yet
        }
      }
      return;
    }

    // Zeige dezenten Werbefrei-Hinweis / Platzhalter im Free-Tarif, solange AdSense noch nicht aktiv ist
    adSlot.hidden = false;
  }

  window.FinanzplanMonetization = {
    getConsent: loadConsent,
    saveConsent,
    isProActive,
    isAdSenseConfigured,
    applyAdState
  };

  document.addEventListener('DOMContentLoaded', () => {
    applyAdState(loadConsent());
  });
})();

const fs = require('fs');
const path = require('path');

function safeReadJson(relPath, fallback) {
  try {
    const raw = fs.readFileSync(path.join(__dirname, relPath), 'utf8');
    return JSON.parse(raw);
  } catch (e) {
    return fallback;
  }
}

function isPublishedSeoArticle(art) {
  if (!art || typeof art !== 'object') return false;
  if (art.published === false) return false;
  const rawStatus = String(art.status || '').trim().toLowerCase();
  if (rawStatus === 'draft') return false;
  if (art.published === true || rawStatus === 'published') return true;
  if (art.isCustom === true) return false;
  return true;
}

function getArticles() {
  return safeReadJson('migrated_blogs.json', []);
}

function getSoftwareServices() {
  return safeReadJson('data/software_products.json', []);
}

function getCoreServices() {
  return safeReadJson('data/services.json', []);
}

function slugifyServiceText(text) {
  return String(text || '')
    .toLowerCase()
    .trim()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 96);
}

function getServiceSlug(svc, fallbackSlug = '') {
  if (svc && svc.seoSlug && String(svc.seoSlug).trim()) {
    return slugifyServiceText(svc.seoSlug);
  }
  if (svc && svc.seoUrl && String(svc.seoUrl).trim()) {
    const cleaned = String(svc.seoUrl).trim().replace(/[#?].*$/, '').replace(/\/+$/, '');
    const m = cleaned.match(/\/services\/([^/]+)$/i);
    if (m && m[1]) return slugifyServiceText(decodeURIComponent(m[1]));
  }
  if (svc && svc.slug && String(svc.slug).trim()) return slugifyServiceText(svc.slug);
  if (svc && svc.key && String(svc.key).trim()) return slugifyServiceText(svc.key);
  if (svc && svc.id && String(svc.id).trim()) return slugifyServiceText(svc.id);
  if (fallbackSlug) return slugifyServiceText(fallbackSlug);
  if (svc && svc.title) return slugifyServiceText(svc.title);
  return '';
}

function getServiceCanonicalUrl(svc, fallbackSlug = '') {
  const raw = svc && svc.seoUrl ? String(svc.seoUrl).trim() : '';
  if (raw) {
    if (/^https?:\/\//i.test(raw)) return raw.replace(/\/+$/, '');
    if (raw.startsWith('/')) return ('https://fixfly.in' + raw).replace(/\/+$/, '');
  }
  const slug = getServiceSlug(svc, fallbackSlug);
  return slug ? `https://fixfly.in/services/${slug}` : 'https://fixfly.in/services';
}

const ROUTE_SEO_META = {
  home: {
    title: "Fixfly Innovations Pvt. Ltd. | Doorstep Laptop, MacBook & PC Repair",
    description: "Fixfly Innovations Pvt. Ltd. provides multi-brand doorstep laptop, MacBook, and desktop PC repair & maintenance service across Mumbai, Pune, Bangalore & New Delhi. Up to 6 Months Limited Parts Warranty (T&C apply). Call 9931354354.",
    path: "/"
  },
  services: {
    title: "Doorstep Laptop, MacBook & PC Repair Services | Fixfly Innovations",
    description: "Explore Fixfly's doorstep laptop repair, deep thermal cleaning, MacBook diagnostics, desktop repair, and motherboard chip-level services. We are located on these places: Delhi, Mumbai, Thane, Pune & Bangalore.",
    path: "/services"
  },
  "laptop-repair": {
    title: "Doorstep Laptop Repair Service at Home | Fixfly Innovations",
    description: "Doorstep laptop repair & hardware diagnostics (screens, batteries, keyboards, hinges, power faults) in Delhi, Mumbai, Thane, Pune & Bangalore.",
    path: "/laptop-repair"
  },
  "macbook-repair": {
    title: "Doorstep Apple MacBook Repair & Diagnostics | Fixfly Innovations",
    description: "MacBook Air & Pro hardware diagnostics, battery replacement, trackpad/keyboard service, and logic board repair in Delhi, Mumbai, Thane, Pune & Bangalore.",
    path: "/macbook-repair"
  },
  "desktop-repair": {
    title: "Doorstep Desktop PC & Workstation Repair | Fixfly Innovations",
    description: "On-site desktop tower repair, SMPS power testing, RAM/SSD upgrades, and workstation maintenance by experienced Fixfly technicians.",
    path: "/desktop-repair"
  },
  "deep-cleaning": {
    title: "Doorstep Laptop Deep Thermal Cleaning & Repasting | Fixfly Innovations",
    description: "Laptop cooling fan cleaning, dust removal, and thermal paste replacement at your home or office desk starting ₹799.",
    path: "/deep-cleaning"
  },
  "all-in-one-pc-repair": {
    title: "Doorstep All-in-One PC Repair & Upgrades | Fixfly Innovations",
    description: "Doorstep All-in-One PC & iMac repair, display/power diagnostics, SSD/RAM upgrades, and cooling maintenance in Delhi, Mumbai, Thane, Pune & Bangalore.",
    path: "/all-in-one-pc-repair"
  },
  "gaming-pc-repair": {
    title: "Doorstep Gaming PC Repair, GPU & Thermal Maintenance | Fixfly Innovations",
    description: "Custom Gaming PC diagnostics, GPU/PSU troubleshooting, AIO cooler cleaning, thermal repasting, and performance upgrades at your doorstep.",
    path: "/gaming-pc-repair"
  },
  amc: {
    title: "Annual Maintenance Contracts (AMC) for Laptops & PCs | Fixfly Innovations",
    description: "Request customized Annual Maintenance Contracts (AMC) from Fixfly Innovations Pvt. Ltd. for laptops, desktops, All-in-One PCs, and gaming workstations.",
    path: "/amc"
  },
  "my-bookings": {
    title: "My Bookings, Invoices & Warranty Claims | Fixfly Innovations",
    description: "View your Fixfly service bookings, download standard service invoice PDFs, and manage active spare part warranty claims.",
    path: "/my-bookings",
    robots: "noindex, nofollow"
  },
  software: {
    title: "Software Installation, OS Setup & Troubleshooting Support | Fixfly Innovations",
    description: "Remote and doorstep OS clean install, Office configuration, malware cleanup, and driver troubleshooting using the customer's valid official license.",
    path: "/software"
  },
  products: {
    title: "Fixfly Thermal Paste, Cleaning Kits & Hardware Accessories | Amazon Store",
    description: "Browse Fixfly thermal compound, screen cleaning kits, and laptop cooling accessories on the Fixfly Innovations Amazon India Brand Store.",
    path: "/products"
  },
  support: {
    title: "Customer Support & Booking Help | Fixfly Innovations (9931354354)",
    description: "Contact Fixfly's repair support desk (9:00 AM - 9:30 PM daily) for doorstep bookings, warranty claims, and service status updates.",
    path: "/support"
  },
  blog: {
    title: "Laptop & MacBook Repair Guides & Tech Blog | Fixfly Innovations",
    description: "Practical laptop troubleshooting articles, overheating prevention guides, SSD upgrade tips, and city-specific repair insights from Fixfly technicians.",
    path: "/blog"
  },
  about: {
    title: "About Fixfly Innovations Pvt. Ltd. | Multi-City Repair Provider",
    description: "Learn about Fixfly Innovations Pvt. Ltd. (est. 2019). We are located on these places: Delhi, Mumbai, Thane, Pune, and Bangalore.",
    path: "/about"
  },
  contact: {
    title: "Contact Fixfly Innovations | Helpline 9931354354",
    description: "Contact Fixfly Innovations Pvt. Ltd. We are located on these places: Delhi, Mumbai, Thane, Pune, and Bangalore.",
    path: "/contact"
  },
  warranty: {
    title: "Limited Warranty Policy (Up to 6 Months on Parts) | Fixfly Innovations",
    description: "Read Fixfly's transparent limited warranty terms covering replacement parts supplied by Fixfly, exclusions, and claim procedure.",
    path: "/warranty"
  },
  terms: {
    title: "Terms & Conditions, Pricing & Cancellation Policy | Fixfly Innovations",
    description: "Review Fixfly's service terms, upfront diagnostic pricing disclosures, booking cancellation terms, data backup responsibility, and service scope.",
    path: "/terms"
  },
  privacy: {
    title: "Privacy Policy & Data Protection | Fixfly Innovations Pvt. Ltd.",
    description: "Understand how Fixfly Innovations Pvt. Ltd. collects, uses, and protects booking contact information and device privacy during service.",
    path: "/privacy"
  },
  "admin-portal": {
    title: "Admin Portal | Fixfly Innovations Pvt. Ltd.",
    description: "Internal management portal for Fixfly Innovations Pvt. Ltd.",
    path: "/admin-portal",
    robots: "noindex, nofollow"
  }
};

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function findArticleByUrlSlug(rawSlug) {
  if (!rawSlug) return null;
  const trimmed = rawSlug.replace(/^\/+|\/+$/g, '').replace(/^blog\//i, '');
  const lowerTrimmed = trimmed.toLowerCase();
  let decoded = trimmed;
  try { decoded = decodeURIComponent(trimmed); } catch (e) {}
  const lowerDecoded = decoded.toLowerCase();

  return getArticles().find(a => {
    if (!a || !a.slug || !isPublishedSeoArticle(a)) return false;
    const s = String(a.slug);
    if (s === trimmed || s.toLowerCase() === lowerTrimmed || s === decoded || s.toLowerCase() === lowerDecoded) return true;
    try {
      const sDec = decodeURIComponent(s);
      if (sDec === decoded || sDec.toLowerCase() === lowerDecoded) return true;
    } catch (e) {}
    return false;
  }) || null;
}

function findSoftwareByUrlSlug(swSlug) {
  if (!swSlug) return null;
  const clean = swSlug.replace(/^\/+|\/+$/g, '').toLowerCase();
  return getSoftwareServices().find(p => {
    if (!p) return false;
    if (p.id && p.id.toLowerCase() === clean) return true;
    if (p.title) {
      const slugTitle = p.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      if (slugTitle === clean) return true;
    }
    return false;
  }) || null;
}

function findServiceByUrlSlug(svcSlug, servicesList) {
  if (!svcSlug) return null;
  let decoded = String(svcSlug);
  try { decoded = decodeURIComponent(decoded); } catch (e) {}
  const cleanRaw = decoded.replace(/^\/+|\/+$/g, '').replace(/^services\//i, '').toLowerCase();
  const cleanNorm = slugifyServiceText(cleanRaw);
  const list = Array.isArray(servicesList) ? servicesList : getCoreServices();
  return list.find(s => {
    if (!s) return false;
    const candidates = [
      s.seoSlug,
      s.slug,
      s.id,
      s.key,
      s.title
    ];
    if (s.seoUrl) {
      const urlClean = String(s.seoUrl).replace(/[#?].*$/, '').replace(/\/+$/, '');
      const m = urlClean.match(/\/services\/([^/]+)$/i);
      if (m && m[1]) {
        try { candidates.push(decodeURIComponent(m[1])); } catch (e) { candidates.push(m[1]); }
      }
    }
    return candidates.some(c => {
      if (!c) return false;
      const lower = String(c).trim().toLowerCase();
      return lower === cleanRaw || slugifyServiceText(lower) === cleanNorm;
    });
  }) || null;
}

function buildServiceSeo(svc, slugFallback = '') {
  const slug = getServiceSlug(svc, slugFallback);
  const canonicalUrl = getServiceCanonicalUrl(svc, slug);
  const baseTitle = (svc.metaTitle && String(svc.metaTitle).trim())
    || (svc.seoTitle && String(svc.seoTitle).trim())
    || `${svc.title || 'Doorstep Repair Service'} | Fixfly Innovations`;
  const rawDesc = (svc.metaDescription && String(svc.metaDescription).trim())
    || (svc.description && String(svc.description).trim())
    || `${svc.title || 'Doorstep repair'} at your home or office desk by Fixfly Innovations Pvt. Ltd. in Delhi, Mumbai, Thane, Pune & Bangalore.`;
  const description = rawDesc.replace(/<[^>]*>/g, '').trim().substring(0, 160);
  const ogImage = String(svc.imageUrl || svc.image || '').trim();
  const ogImageAlt = String(svc.imageAlt || svc.imageAltText || svc.title || '').trim();

  const priceNumMatch = String(svc.rate || svc.fallbackRate || '').replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
  const serviceNode = {
    "@type": "Service",
    "name": svc.title || 'Doorstep Repair Service',
    "serviceType": svc.category || "Laptop & Computer Repair",
    "description": String(svc.description || description).trim(),
    "provider": {
      "@type": "Organization",
      "name": "Fixfly Innovations Pvt. Ltd.",
      "url": "https://fixfly.in/",
      "telephone": "+91-9931354354"
    },
    "areaServed": ["Delhi", "Mumbai", "Thane", "Pune", "Bangalore"],
    "url": canonicalUrl
  };
  if (ogImage) serviceNode.image = ogImage;
  if (priceNumMatch) {
    serviceNode.offers = {
      "@type": "Offer",
      "priceCurrency": "INR",
      "price": priceNumMatch[1],
      "availability": "https://schema.org/InStock",
      "url": canonicalUrl
    };
  }

  return {
    title: baseTitle,
    description,
    canonicalUrl,
    ogType: 'website',
    ogImage,
    ogImageAlt,
    robots: 'index, follow',
    schema: {
      "@context": "https://schema.org",
      "@graph": [
        serviceNode,
        {
          "@type": "BreadcrumbList",
          "itemListElement": [
            { "@type": "ListItem", "position": 1, "name": "Home", "item": "https://fixfly.in/" },
            { "@type": "ListItem", "position": 2, "name": "Services", "item": "https://fixfly.in/services" },
            { "@type": "ListItem", "position": 3, "name": svc.title || slug, "item": canonicalUrl }
          ]
        }
      ]
    }
  };
}

function renderServiceSsrBodyHtml(svc, canonicalUrl) {
  const title = escapeHtml(svc.title || 'Doorstep Repair Service');
  const badge = escapeHtml(svc.badge || 'Doorstep Service');
  const rate = escapeHtml(svc.rate || svc.fallbackRate || '₹199');
  const desc = escapeHtml(svc.description || svc.metaDescription || '');
  const techDetails = escapeHtml(svc.techDetails || 'ESD-safe tools and doorstep diagnostic equipment carried by trained technicians.');
  const imgUrl = escapeHtml(svc.imageUrl || svc.image || '');
  const imgAlt = escapeHtml(svc.imageAlt || svc.imageAltText || svc.title || 'Fixfly doorstep repair service');
  const url = escapeHtml(canonicalUrl || getServiceCanonicalUrl(svc));
  const inclusions = Array.isArray(svc.inclusions) ? svc.inclusions : [];
  const waText = encodeURIComponent(`Hi Fixfly, I want to book ${svc.title || 'Doorstep Repair'} (${svc.rate || svc.fallbackRate || '₹199'}).`);

  return `        <article class="space-y-6">
          <nav aria-label="Breadcrumb" class="text-xs font-semibold text-slate-500 flex flex-wrap items-center gap-1.5">
            <a href="/" class="hover:text-brandBlue">Home</a>
            <span>/</span>
            <a href="/services" class="hover:text-brandBlue">Services</a>
            <span>/</span>
            <span class="text-brandNavy font-bold">${title}</span>
          </nav>
          <div class="flex flex-col md:flex-row gap-6 items-start">
            ${imgUrl ? `<img src="${imgUrl}" alt="${imgAlt}" class="w-full md:w-72 h-56 rounded-2xl object-cover bg-slate-100 border border-slate-200 shadow-sm flex-shrink-0">` : ''}
            <div class="space-y-3 flex-1">
              <span class="inline-block text-[11px] font-extrabold text-brandBlue bg-blue-50 px-3 py-1 rounded-lg border border-blue-200 uppercase tracking-wider">${badge}</span>
              <h1 class="text-2xl sm:text-4xl font-black text-brandNavy font-heading leading-tight">${title}</h1>
              <div class="text-3xl font-black text-brandBlue">${rate} <span class="text-xs text-slate-500 font-semibold">Starting Diagnostic &amp; On-Site Labor</span></div>
              <p class="text-sm sm:text-base text-slate-600 leading-relaxed">${desc}</p>
              <div class="p-3 bg-amber-50 rounded-xl border border-amber-200 text-xs font-bold text-amber-900">
                Up to 6 Months Limited Parts Warranty (T&amp;C Apply) • Helpline: 9931354354
              </div>
              <div class="flex flex-wrap gap-2.5 pt-1">
                <a href="tel:9931354354" class="bg-brandBlue hover:bg-[#0665af] text-white font-extrabold text-sm py-3 px-5 rounded-xl shadow-md">Call 9931354354</a>
                <a href="https://wa.me/919931354354?text=${waText}" target="_blank" rel="noopener" class="bg-[#25D366] hover:bg-[#20bd5a] text-white font-extrabold text-sm py-3 px-5 rounded-xl shadow-md">Book on WhatsApp</a>
              </div>
            </div>
          </div>
          ${inclusions.length ? `<div class="p-5 bg-slate-50 rounded-2xl border border-slate-200 space-y-2.5">
            <h2 class="text-base font-extrabold text-brandNavy font-heading">What's Included</h2>
            <ul class="space-y-2 text-sm text-slate-700">${inclusions.map(inc => `<li>✓ ${escapeHtml(inc)}</li>`).join('')}</ul>
          </div>` : ''}
          <div class="p-4 bg-white rounded-2xl border border-slate-200 text-xs text-slate-600">
            <strong class="text-brandNavy">Technician Kit Standard:</strong> ${techDetails}
          </div>
          <div class="text-[11px] text-slate-400">Service URL: <a href="${url}" class="underline hover:text-brandBlue">${url}</a></div>
        </article>`;
}

function buildRouteSeo(requestPath) {
  let cleanPath = (requestPath || '/').split('?')[0];
  cleanPath = cleanPath.replace(/\/index\.html$/i, '/').replace(/\.html$/i, '');
  const noSlash = cleanPath.replace(/^\/+|\/+$/g, '');
  const lower = noSlash.toLowerCase();

  if (!noSlash || lower === 'index') {
    const m = ROUTE_SEO_META.home;
    return {
      title: m.title,
      description: m.description,
      canonicalUrl: 'https://fixfly.in/',
      ogType: 'website',
      robots: 'index, follow',
      schema: {
        "@context": "https://schema.org",
        "@type": "WebPage",
        "name": m.title,
        "description": m.description,
        "url": "https://fixfly.in/"
      }
    };
  }

  // Dedicated software setup service routes: /software/sw-*
  if (lower.startsWith('software/')) {
    const swSlug = noSlash.slice('software/'.length);
    const prod = findSoftwareByUrlSlug(swSlug);
    if (prod) {
      const title = `${prod.title} | Software Setup Support | Fixfly`;
      const description = (prod.description || `${prod.title} with remote or doorstep technical setup assistance from Fixfly Innovations Pvt. Ltd.`).substring(0, 160);
      const canonicalUrl = `https://fixfly.in/software/${prod.id}`;
      return {
        title,
        description,
        canonicalUrl,
        ogType: 'website',
        robots: 'index, follow',
        schema: {
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "Service",
              "name": prod.title,
              "serviceType": prod.category || "Software Installation & Troubleshooting",
              "description": prod.description || "",
              "provider": {
                "@type": "Organization",
                "name": "Fixfly Innovations Pvt. Ltd.",
                "url": "https://fixfly.in/"
              },
              "areaServed": ["Delhi", "Mumbai", "Thane", "Pune", "Bangalore"],
              "url": canonicalUrl
            },
            {
              "@type": "BreadcrumbList",
              "itemListElement": [
                { "@type": "ListItem", "position": 1, "name": "Home", "item": "https://fixfly.in/" },
                { "@type": "ListItem", "position": 2, "name": "Software Setup Support", "item": "https://fixfly.in/software" },
                { "@type": "ListItem", "position": 3, "name": prod.title, "item": canonicalUrl }
              ]
            }
          ]
        }
      };
    }
  }

  // Dedicated individual service SEO routes: /services/<seoSlug>
  if (lower.startsWith('services/')) {
    const svcSlug = noSlash.slice('services/'.length);
    const svc = findServiceByUrlSlug(svcSlug);
    if (svc) {
      return buildServiceSeo(svc, svcSlug);
    }
  }

  // Known static & service routes
  const mappedKey = lower === 'buy-products' ? 'products' : lower;
  if (ROUTE_SEO_META[mappedKey]) {
    const m = ROUTE_SEO_META[mappedKey];
    const canonicalUrl = 'https://fixfly.in' + m.path;
    return {
      title: m.title,
      description: m.description,
      canonicalUrl,
      ogType: 'website',
      robots: m.robots || 'index, follow',
      schema: {
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "WebPage",
            "name": m.title,
            "description": m.description,
            "url": canonicalUrl
          },
          {
            "@type": "BreadcrumbList",
            "itemListElement": [
              { "@type": "ListItem", "position": 1, "name": "Home", "item": "https://fixfly.in/" },
              { "@type": "ListItem", "position": 2, "name": m.title.split('|')[0].trim(), "item": canonicalUrl }
            ]
          }
        ]
      }
    };
  }

  // Blog article slugs (including percent-encoded UTF-8 slugs)
  const article = findArticleByUrlSlug(noSlash);
  if (article) {
    const fallbackImg = 'https://images.unsplash.com/photo-1588872657578-7efd1f1555ed?auto=format&fit=crop&w=1200&q=80';
    const cleanExcerpt = String(article.excerpt || article.title || '').replace(/<[^>]*>/g, '').trim().substring(0, 160);
    const title = `${article.title} | Fixfly Innovations Pvt. Ltd.`;
    const canonicalUrl = `https://fixfly.in/${article.slug}/`;
    return {
      title,
      description: cleanExcerpt,
      canonicalUrl,
      ogType: 'article',
      robots: 'index, follow',
      schema: {
        "@context": "https://schema.org",
        "@graph": [
          {
            "@type": "BlogPosting",
            "headline": article.title,
            "description": cleanExcerpt,
            "image": article.image || fallbackImg,
            "url": canonicalUrl,
            "publisher": {
              "@type": "Organization",
              "name": "Fixfly Innovations Pvt. Ltd.",
              "url": "https://fixfly.in/"
            }
          },
          {
            "@type": "BreadcrumbList",
            "itemListElement": [
              { "@type": "ListItem", "position": 1, "name": "Home", "item": "https://fixfly.in/" },
              { "@type": "ListItem", "position": 2, "name": "Blog", "item": "https://fixfly.in/blog" },
              { "@type": "ListItem", "position": 3, "name": article.title, "item": canonicalUrl }
            ]
          }
        ]
      }
    };
  }

  // Unknown SPA path fallback
  const fallbackMeta = ROUTE_SEO_META.home;
  return {
    title: fallbackMeta.title,
    description: fallbackMeta.description,
    canonicalUrl: 'https://fixfly.in/' + noSlash,
    ogType: 'website',
    robots: 'noindex, follow',
    schema: {
      "@context": "https://schema.org",
      "@type": "WebPage",
      "name": fallbackMeta.title,
      "description": fallbackMeta.description,
      "url": 'https://fixfly.in/' + noSlash
    }
  };
}

const GTM_CONTAINER_ID = 'GTM-MZJM9QHX';
const GTM_HEAD_SNIPPET = `<script async src="https://www.googletagmanager.com/gtm.js?id=${GTM_CONTAINER_ID}"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
</script>`;

function applyGtmHead(html, robotsValue) {
  // Strip any existing GTM-MZJM9QHX scripts first to strictly prevent duplicate installation
  let cleaned = html
    .replace(/<script[^>]*src=["']https:\/\/www\.googletagmanager\.com\/gtm\.js\?id=GTM-MZJM9QHX["'][^>]*><\/script>\s*/gi, '')
    .replace(/<script>\s*window\.dataLayer\s*=\s*window\.dataLayer\s*\|\|\s*\[\];\s*function\s+gtag\(\)\{dataLayer\.push\(arguments\);\}\s*gtag\('js',\s*new Date\(\)\);\s*<\/script>\s*/gi, '');

  const isNoIndex = String(robotsValue || '').toLowerCase().includes('noindex');
  if (isNoIndex) {
    return cleaned
      .replace(/<script[^>]*src=["']https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=G-E35CEKDLNJ["'][^>]*><\/script>\s*/gi, '')
      .replace(/<script>[\s\S]*?gtag\(\s*['"]config['"]\s*,\s*['"]G-E35CEKDLNJ['"]\s*\);[\s\S]*?<\/script>\s*/gi, '')
      .replace(/\/\*\s*FIXFLY_CONVERSION_READINESS_START\s*\*\/[\s\S]*?\/\*\s*FIXFLY_CONVERSION_READINESS_END\s*\*\//gi, '');
  }

  return cleaned.replace(/<head([^>]*)>\s*/i, `<head$1>\n${GTM_HEAD_SNIPPET}\n  `);
}

function injectSsrHead(html, seo) {
  const safeTitle = escapeHtml(seo.title);
  const safeDesc = escapeHtml(seo.description);
  const safeUrl = escapeHtml(seo.canonicalUrl);
  const safeType = escapeHtml(seo.ogType || 'website');
  const safeRobots = escapeHtml(seo.robots || 'index, follow');
  const safeJsonLd = JSON.stringify(seo.schema || {}).replace(/</g, '\\u003c');

  let withSeo = html
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`)
    .replace(/<meta\s+name="description"\s+content="[^"]*"\s*>/i, `<meta name="description" content="${safeDesc}">`)
    .replace(/<meta\s+name="robots"\s+content="[^"]*"\s*>/i, `<meta name="robots" content="${safeRobots}">`)
    .replace(/<link\s+rel="canonical"\s+href="[^"]*"\s*>/i, `<link rel="canonical" href="${safeUrl}">`)
    .replace(/<meta\s+property="og:type"\s+content="[^"]*"\s*>/i, `<meta property="og:type" content="${safeType}">`)
    .replace(/<meta\s+property="og:url"\s+content="[^"]*"\s*>/i, `<meta property="og:url" content="${safeUrl}">`)
    .replace(/<meta\s+property="og:title"\s+content="[^"]*"\s*>/i, `<meta property="og:title" content="${safeTitle}">`)
    .replace(/<meta\s+property="og:description"\s+content="[^"]*"\s*>/i, `<meta property="og:description" content="${safeDesc}">`)
    .replace(/<meta\s+name="twitter:title"\s+content="[^"]*"\s*>/i, `<meta name="twitter:title" content="${safeTitle}">`)
    .replace(/<meta\s+name="twitter:description"\s+content="[^"]*"\s*>/i, `<meta name="twitter:description" content="${safeDesc}">`)
    .replace(/<script\s+type="application\/ld\+json"\s+id="dynamic-page-schema">[\s\S]*?<\/script>/i, `<script type="application/ld+json" id="dynamic-page-schema">${safeJsonLd}</script>`);

  if (seo.ogImage) {
    const safeImg = escapeHtml(seo.ogImage);
    withSeo = withSeo
      .replace(/<meta\s+property="og:image"\s+content="[^"]*"\s*>/i, `<meta property="og:image" content="${safeImg}">`)
      .replace(/<meta\s+name="twitter:image"\s+content="[^"]*"\s*>/i, `<meta name="twitter:image" content="${safeImg}">`);
  }
  if (seo.ogImageAlt) {
    const safeAlt = escapeHtml(seo.ogImageAlt);
    withSeo = withSeo.replace(/<meta\s+property="og:image:alt"\s+content="[^"]*"\s*>/i, `<meta property="og:image:alt" content="${safeAlt}">`);
  }

  return applyGtmHead(withSeo, seo.robots);
}

module.exports = {
  GTM_CONTAINER_ID,
  GTM_HEAD_SNIPPET,
  ROUTE_SEO_META,
  slugifyServiceText,
  getArticles,
  getSoftwareServices,
  getCoreServices,
  getServiceSlug,
  getServiceCanonicalUrl,
  findArticleByUrlSlug,
  isPublishedSeoArticle,
  findSoftwareByUrlSlug,
  findServiceByUrlSlug,
  buildServiceSeo,
  renderServiceSsrBodyHtml,
  buildRouteSeo,
  injectSsrHead
};

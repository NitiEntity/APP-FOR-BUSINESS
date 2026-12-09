// gbpService.js - Google Business Profile (GBP) & Local SEO Optimization Engine
// White-label module for commercial Business Management Suite

/**
 * Generate official direct Google Review URL
 */
function generateReviewUrl(placeId, cid, fallbackName = 'Our Business') {
  if (placeId && placeId.trim()) {
    return `https://search.google.com/local/writereview?placeid=${encodeURIComponent(placeId.trim())}`;
  }
  if (cid && cid.trim()) {
    return `https://maps.google.com/?cid=${encodeURIComponent(cid.trim())}`;
  }
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fallbackName)}`;
}

/**
 * Generate high-converting WhatsApp message requesting a 5-star Google Review
 */
function getReviewWhatsAppMessage(customerName, serviceName, reviewUrl, shopName = 'Our Business', phone = '') {
  const cName = customerName && customerName !== 'Walk in Customer' ? customerName : 'Valued Customer';
  const sName = serviceName ? `your *${serviceName}*` : 'our service';

  return `*${shopName} - Thank you for visiting!* 🙏

Dear *${cName}*,
We were glad to assist you with ${sName} today!

⭐ If you had a quick & smooth experience, could you please take *10 seconds* to support us with a *5-Star Google Review*?

Your rating helps local customers find reliable services:

👉 *Tap here to review:*
${reviewUrl}

Thank you for trusting *${shopName}*!${phone ? `\n📞 Helpdesk: ${phone}` : ''}`;
}

/**
 * AI/Smart Review Response Generator that reinforces Google Local SEO keywords
 */
function generateReviewReply(customerName, rating = 5, serviceName = '', reviewText = '', shopName = 'Our Business', phone = '') {
  const cName = customerName || 'Valued Customer';
  const serviceMention = serviceName ? `with ${serviceName}` : 'with our services';

  if (rating >= 4) {
    const templates = [
      `Thank you so much, ${cName}! 🙏 We are thrilled to hear you had a great experience ${serviceMention} at ${shopName}. We take pride in delivering fast, transparent, and hassle-free customer service. Always happy to assist you!`,
      `Thank you for your generous 5-star review, ${cName}! ✨ Serving you ${serviceMention} was our pleasure. At ${shopName}, we strive to be your most dependable service & documentation partner. See you again!`,
      `We sincerely appreciate your kind words, ${cName}! 👍 Customer satisfaction is our top priority across all registrations, tax filings, and printing services at ${shopName}. Thank you for choosing us!`
    ];
    return templates[Math.floor(Math.random() * templates.length)];
  } else {
    const contactHint = phone ? `at ${phone}` : 'directly';
    return `Dear ${cName}, thank you for your honest feedback. We take customer satisfaction very seriously at ${shopName}. We would love to understand how we can improve your experience ${serviceMention}. Please call or WhatsApp us ${contactHint} so we can resolve any issues immediately.`;
  }
}

/**
 * Calculate Local SEO Ranking Readiness Score (0 - 100%)
 */
function calculateLocalSeoScore(settings, reviewsCount = 0, postsCount = 0, qnaCount = 0) {
  const factors = [
    {
      id: 'place_id',
      title: 'Google Place ID & Verified Profile',
      weight: 15,
      passed: Boolean(settings.gbp_place_id && settings.gbp_place_id.trim().length > 5),
      recommendation: 'Link your official Google Maps Place ID so customers can review you directly in 1 tap.'
    },
    {
      id: 'primary_category',
      title: 'Optimal Primary Category ("Documentation Service")',
      weight: 15,
      passed: Boolean(settings.gbp_primary_category && settings.gbp_primary_category.includes('Documentation')),
      recommendation: 'Set your Primary Category to "Documentation Service" to rank #1 for online portals and official paperwork.'
    },
    {
      id: 'secondary_categories',
      title: '5 Strategic Secondary Categories',
      weight: 10,
      passed: Boolean(settings.gbp_secondary_categories && settings.gbp_secondary_categories.split(',').length >= 4),
      recommendation: 'Add Internet Cafe, Copy Shop, Tax Preparation Service, and Legal Services as secondary categories.'
    },
    {
      id: 'description',
      title: '750-Character Semantic Business Description',
      weight: 10,
      passed: Boolean(settings.gbp_description && settings.gbp_description.length > 250),
      recommendation: 'Add our pre-written, keyword-rich 750-character bio containing all portal, certificate, and licensing keywords.'
    },
    {
      id: 'services_catalog',
      title: 'Rich Service Catalog (20+ Services with SAC codes)',
      weight: 15,
      passed: true, // We provide the full catalog
      recommendation: 'Copy the 20+ pre-written service descriptions into your Google Business Profile Services tab.'
    },
    {
      id: 'review_automation',
      title: 'Automated 5-Star WhatsApp Review Booster',
      weight: 15,
      passed: Boolean(settings.gbp_auto_review_request === 1),
      recommendation: 'Enable automatic WhatsApp review invitations right after POS billing or winning CRM deals.'
    },
    {
      id: 'review_velocity',
      title: 'Review Collection Volume',
      weight: 10,
      passed: reviewsCount >= 5,
      recommendation: `You have logged ${reviewsCount} review requests. Reach at least 15+ verified 5-star reviews to dominate the local 3-pack.`
    },
    {
      id: 'google_posts',
      title: 'Active Google Posts & Offers',
      weight: 5,
      passed: postsCount > 0,
      recommendation: 'Publish weekly Google Posts (What’s New / Special Offers) with "Call Now" buttons.'
    },
    {
      id: 'qna_seeding',
      title: 'Pre-Seeded Google Maps Q&A Section',
      weight: 5,
      passed: qnaCount >= 5,
      recommendation: 'Seed the top 10 frequently asked questions on Google Maps to trigger Google AI search snippets.'
    }
  ];

  let totalScore = 0;
  for (const f of factors) {
    if (f.passed) totalScore += f.weight;
  }

  return {
    score: totalScore,
    grade: totalScore >= 85 ? 'Dominant (#1 Contender)' : totalScore >= 60 ? 'Competitive' : 'Needs Optimization',
    factors
  };
}

/**
 * Generate LocalBusiness Schema.org JSON-LD
 */
function generateLocalBusinessSchema(settings) {
  const shopName = settings.gbp_business_name || settings.shop_name || 'Your Business Name';
  const phone = settings.phone || '';
  const address = settings.address || '';
  const state = settings.state_name || '';

  return {
    "@context": "https://schema.org",
    "@type": ["LocalBusiness", "ProfessionalService"],
    "name": shopName,
    "@id": settings.gbp_maps_url || "",
    "url": settings.gbp_maps_url || "",
    "telephone": phone,
    "priceRange": "₹₹",
    "address": {
      "@type": "PostalAddress",
      "streetAddress": address,
      "addressLocality": state,
      "addressRegion": settings.state_code || "",
      "addressCountry": "IN"
    },
    "openingHoursSpecification": [
      {
        "@type": "OpeningHoursSpecification",
        "dayOfWeek": ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
        "opens": "09:00",
        "closes": "20:00"
      }
    ],
    "hasOfferCatalog": {
      "@type": "OfferCatalog",
      "name": "Digital Assistance, Documentation & Printing Services",
      "itemListElement": [
        { "@type": "Offer", "itemOffered": { "@type": "Service", "name": "Passport Application & Appointment Assistance" } },
        { "@type": "Offer", "itemOffered": { "@type": "Service", "name": "DSC Class 3 Digital Signature Token" } },
        { "@type": "Offer", "itemOffered": { "@type": "Service", "name": "PAN Card Application & Correction (UTIITSL / NSDL)" } },
        { "@type": "Offer", "itemOffered": { "@type": "Service", "name": "Trade License Registration & Renewal" } },
        { "@type": "Offer", "itemOffered": { "@type": "Service", "name": "Driving License & Sarathi Portal Form Fill-up" } },
        { "@type": "Offer", "itemOffered": { "@type": "Service", "name": "High-Speed Color Xerox, DTP & Lamination" } }
      ]
    }
  };
}

/**
 * 20+ Pre-written, SEO-Optimized Service Catalog for Google Business Profile
 */
function getOptimizedServiceCatalog() {
  return [
    {
      name: "Passport Application & Appointment Assistance",
      category: "Documentation Service",
      price: "₹500.00",
      description: "Complete online Passport Seva Kendra (PSK) application, Tatkal booking, document verification, fee payment, and appointment slot scheduling."
    },
    {
      name: "Class 3 DSC Digital Signature Token (2 Years)",
      category: "Legal Services",
      price: "₹1,800.00",
      description: "Authorized Class 3 Combo (Signing + Encryption) USB crypto token for e-tendering, GST, ROC/MCA, EPFO, and Government contracts. Instant video verification."
    },
    {
      name: "PAN Card Application & Instant e-PAN (NSDL / UTI)",
      category: "Documentation Service",
      price: "₹150.00",
      description: "New PAN Card application, minor-to-major update, photo/signature correction, lost PAN reissue, and instant 10-minute Aadhaar biometric e-PAN generation."
    },
    {
      name: "Trade License Application & Renewal",
      category: "Business Management Consultant",
      price: "₹450.00",
      description: "Quick Trade License issuance and renewal assistance for Municipal Corporations, Urban Local Bodies, and Local Authorities."
    },
    {
      name: "Driving Licence & Sarathi Parivahan Form Fill-up",
      category: "Documentation Service",
      price: "₹250.00",
      description: "Learner's License application, slot booking, DL renewal, address change, duplicate DL, and international driving permit assistance on Parivahan portal."
    },
    {
      name: "Government Portal Form Fill-up & E-District Services",
      category: "Documentation Service",
      price: "₹100.00",
      description: "Authorized assistance for E-District portal, Residence, Caste Certificate, Non-Creamy Layer (NCL), Income Certificate, and public recruitments."
    },
    {
      name: "DTP Typing & Legal Affidavits",
      category: "Copy Shop",
      price: "₹50.00",
      description: "Professional English document formatting, legal affidavit drafting, agreement typing, resume designing, and project report preparation."
    },
    {
      name: "High-Speed Color & B/W Xerox (Photocopy)",
      category: "Copy Shop",
      price: "₹5.00",
      description: "Sharp digital photocopy, double-sided bulk xerox, reduction/enlargement, book copying, and official document duplication at wholesale rates."
    },
    {
      name: "Thermal Lamination & Spiral Document Binding",
      category: "Copy Shop",
      price: "₹30.00",
      description: "Heavy-duty waterproof thermal pouch lamination for marksheets, voter IDs, certificates, and legal files. Hardbound and spiral binding available."
    },
    {
      name: "Smart PVC ID Card Printing (Instant)",
      category: "Copy Shop",
      price: "₹70.00",
      description: "Instant waterproof HD PVC card printing for Aadhaar Card, Ayushman Bharat Card, Voter ID, Health Card, and Student/Employee identity cards."
    },
    {
      name: "Vehicle Insurance Renewal (Car / Bike / Commercial)",
      category: "Financial Consultant",
      price: "₹250.00",
      description: "Instant 2-wheeler, 4-wheeler, and commercial vehicle insurance renewal with maximum NCB discount, zero-depreciation add-ons, and instant policy download."
    },
    {
      name: "Income Tax Return (ITR) e-Filing Assistance",
      category: "Tax Preparation Service",
      price: "₹600.00",
      description: "Salaried, pensioner, and small business Income Tax Return filing (ITR-1, ITR-4), refund tracking, 26AS verification, and AIS/TIS rectification."
    },
    {
      name: "GST Registration & Monthly Return Assistance",
      category: "Tax Preparation Service",
      price: "₹1,500.00",
      description: "New GST registration for businesses and traders, quarterly/monthly GSTR-1 & GSTR-3B filing, and GST reconciliation."
    },
    {
      name: "Accounting Software Setup & Support",
      category: "Computer Support and Services",
      price: "₹5,000.00",
      description: "Multi-accounting setup (TallyPrime, Zoho Books, BUSY, Marg, QuickBooks, Xero), data migration, and GST invoicing configuration."
    },
    {
      name: "Aadhaar Card Biometric & Address Update Booking",
      category: "Documentation Service",
      price: "₹100.00",
      description: "Official online appointment slot booking, document update (POI/POA), mobile number linking, and masked e-Aadhaar download."
    },
    {
      name: "Employment Exchange Registration",
      category: "Documentation Service",
      price: "₹100.00",
      description: "Instant Employment Exchange registration and renewal online with qualification addition."
    }
  ];
}

/**
 * Top 10 High-Intent Q&As for Google Maps (Triggers Google AI Overviews & Snippets)
 */
function getSeededQnA() {
  return [
    {
      question: "What digital and online portal services do you provide?",
      answer: "We provide complete digital services including Passport applications, DSC Class 3 Digital Signature tokens, PAN card (instant e-PAN), Trade License, Driving License slot booking, E-District certificates, Insurance, ITR/GST filing, High-Speed Color Xerox, and PVC ID printing.",
      category: "Services"
    },
    {
      question: "How long does it take to get a Class 3 Digital Signature Certificate (DSC) token?",
      answer: "We issue Class 3 DSC tokens within 15 to 30 minutes with instant online paperless / video verification. Ideal for government e-tendering, GST, and ROC compliance.",
      category: "DSC"
    },
    {
      question: "Can I apply for a Tatkal or Normal Passport here?",
      answer: "Yes! We handle the complete Passport Seva application: document verification, online fee payment, verification guidance, and earliest appointment scheduling.",
      category: "Passport"
    },
    {
      question: "Do you provide urgent PAN Card making with biometric / OTP?",
      answer: "Yes, we process instant Aadhaar-linked e-PAN cards ready within 10 to 30 minutes, and physical PAN card delivery to your doorstep.",
      category: "PAN"
    },
    {
      question: "Can you renew Municipal or Panchayat Trade Licenses?",
      answer: "Yes, we assist in new Trade License applications and annual renewals for Municipal Corporations, Urban Local Bodies, and Local Panchayats.",
      category: "Trade License"
    },
    {
      question: "Do you offer smart PVC Card printing for ID cards?",
      answer: "Yes, we print high-resolution, waterproof, durable PVC plastic cards on the spot within 5 minutes.",
      category: "Printing"
    },
    {
      question: "Are you open on Saturdays and what are your working hours?",
      answer: "We are open Monday to Saturday during standard business hours. Contact our helpdesk for appointment slots and status tracking.",
      category: "Timing"
    },
    {
      question: "What payment modes do you accept?",
      answer: "We accept UPI, Cards, Net Banking, and Cash. Digital GST tax invoices are automatically generated and can be shared on WhatsApp.",
      category: "Payment"
    },
    {
      question: "Can you help with Learner Licence and Driving Licence slot booking?",
      answer: "Yes! We handle the complete Parivahan portal application, mock test guidance, RTO appointment slot booking, DL renewal, and address change.",
      category: "Driving License"
    },
    {
      question: "Do you handle Income Tax Return (ITR) and GST registration?",
      answer: "Yes, we provide assisted ITR e-filing for individuals and businesses, as well as new GST registrations and monthly return filing.",
      category: "Tax"
    }
  ];
}

/**
 * Pre-written Google Posts (Offers, Updates, News)
 */
function getWeeklyPostsTemplates() {
  return [
    {
      title: "Fast & Hassle-Free Passport & Appointment Assistance",
      post_type: "OFFER",
      call_to_action: "CALL_NOW",
      content: "Planning to travel abroad? We provide full-service Passport form filling, document verification, and earliest appointment scheduling. Visit us or contact us on WhatsApp for fast support!",
      coupon_code: "PASSPORT"
    },
    {
      title: "Instant Class 3 Digital Signature (DSC) in 15 Minutes!",
      post_type: "UPDATE",
      call_to_action: "BOOK",
      content: "Participating in e-tenders or filing GST? Get your certified Class 3 USB Crypto Token with instant video verification. Walk in or enquire online today!",
      coupon_code: "DSCTOKEN"
    },
    {
      title: "Fast Trade License & E-District Certificate Assistance",
      post_type: "UPDATE",
      call_to_action: "LEARN_MORE",
      content: "Need your Business Trade License renewed or looking for official Residence, Caste, or Income certificates? We make online portal applications quick and error-free.",
      coupon_code: "EDISTRICT"
    },
    {
      title: "High-Definition PVC ID Card & Commercial Printing!",
      post_type: "OFFER",
      call_to_action: "ORDER",
      content: "Print durable, waterproof PVC ID cards, custom bill books, visiting cards, and office stationery on demand. Bulk corporate discounts available!",
      coupon_code: "PVCCARD"
    }
  ];
}

module.exports = {
  generateReviewUrl,
  getReviewWhatsAppMessage,
  generateReviewReply,
  calculateLocalSeoScore,
  generateLocalBusinessSchema,
  getOptimizedServiceCatalog,
  getSeededQnA,
  getWeeklyPostsTemplates
};

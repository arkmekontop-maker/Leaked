/* LeakedWiki.site — fictional demo case. Everything here is invented for training. */
(function () {
  'use strict';
  const A = (window.Atlas = window.Atlas || {});

  A.DEMO_BRIEF_TITLE = 'Case Demo — Brief';

  A.DEMO_NOTES = [
    {
      title: 'Case Demo — Brief',
      type: 'note',
      tags: ['case/demo', 'brief'],
      body: `# Operation Paper Harbor (fictional demo case)

> Everything in this case is **invented** for training. Emails use \`.example\`, phones use the 555-01xx range and IPs use documentation ranges.

## Objective
Map the network around [[Northwind Logistics GmbH]] and its suspected intermediary [[Jonas Keller]].

## Entities
- [[Jonas Keller]] — primary subject, claims to coordinate logistics for [[Northwind Logistics GmbH]]
- [[Mara Voss]] — former colleague, linked through [[jkeller_demo88]]
- [[Northwind Logistics GmbH]] — suspected front company, registered at [[Harbor House, 42 Example Street]]
- Contact points: [[j.keller@northwind-mail.example]], [[+1 202 555 0147]]
- Infrastructure: [[northwind-logistics.example]] → [[203.0.113.42]]
- Event: [[Shipment 2026-11-03]]

## Open questions
- [ ] Confirm whether [[jkeller_demo88]] appears on other platforms
- [ ] Check [[203.0.113.42]] against passive DNS history
- [ ] Verify the registered address on the map
- [ ] Pivot on [[mvoss_demo]] and compare profile photos

## Analyst note
The graph view shows two clusters: people on the left, infrastructure on the right. The map view pins the registered address and the warehouse used for the shipment.`
    },
    {
      title: 'Jonas Keller',
      type: 'person',
      tags: ['case/demo'],
      aliases: ['J. Keller', 'jkeller_demo88'],
      attrs: { role: 'Logistics coordinator (claimed)', nationality: 'Austrian', born: '1988 (unconfirmed)', source: 'Case Demo — Brief' },
      body: `Primary subject in [[Case Demo — Brief]].

## Known contact points
- Email: [[j.keller@northwind-mail.example|uses]]
- Phone: [[+1 202 555 0147|uses]]
- Account: [[jkeller_demo88|uses]]

## Associations
- Works with [[Mara Voss]] at [[Northwind Logistics GmbH]]
- Linked to the shipment on [[Shipment 2026-11-03]]

## Notes
- Profile photo reused across two accounts (unverified).
- 2026-11-01: email domain [[northwind-logistics.example]] resolves to [[203.0.113.42]].`
    },
    {
      title: 'Mara Voss',
      type: 'person',
      tags: ['case/demo'],
      aliases: ['M. Voss'],
      attrs: { role: 'Operations manager (demo)', nationality: 'German', source: 'OSINT pivot' },
      body: `Former colleague of [[Jonas Keller]] at [[Northwind Logistics GmbH]].

- Handle: [[mvoss_demo|uses]]
- Seen at [[Harbor Warehouse, Pier 9]] in October 2026.
- Introduced [[Jonas Keller]] to the domain registrar contact (unconfirmed).`
    },
    {
      title: 'j.keller@northwind-mail.example',
      type: 'email',
      tags: ['case/demo'],
      attrs: { provider: 'Self-hosted (MX → northwind-logistics.example)', status: 'Active (demo)', source: 'Case Demo — Brief' },
      body: `Mailbox tied to [[Jonas Keller]].

- Domain: [[northwind-logistics.example]]
- Recovery account linked to phone [[+1 202 555 0147]] (fictional finding)
- Breach check: no demo data`
    },
    {
      title: '+1 202 555 0147',
      type: 'phone',
      tags: ['case/demo'],
      attrs: { country: 'United States (555-01xx fictional range)', lineType: 'Mobile (demo)', status: 'Active (demo)' },
      body: `Phone number used by [[Jonas Keller]].

- Messenger profile: [[jkeller_demo88|linked to]]
- Recovery number for [[j.keller@northwind-mail.example]]
- Registered region: Washington, D.C. (demo)`
    },
    {
      title: 'jkeller_demo88',
      type: 'username',
      tags: ['case/demo'],
      attrs: { platform: 'Multiple (demo)', displayName: 'J. K.', firstSeen: '2026-09-12' },
      body: `Handle linked to [[Jonas Keller]] and [[Mara Voss]] (demo).

- Also referenced by [[j.keller@northwind-mail.example]]
- Same avatar hash as [[mvoss_demo]] (training example)
- Messenger account tied to [[+1 202 555 0147]]`
    },
    {
      title: 'mvoss_demo',
      type: 'username',
      tags: ['case/demo'],
      attrs: { platform: 'Multiple (demo)', displayName: 'Mara V.', firstSeen: '2026-08-30' },
      body: `Account used by [[Mara Voss]].

- Avatar hash matches [[jkeller_demo88]] (training example)
- Mentions [[Harbor Warehouse, Pier 9]] in a post on [[Shipment 2026-11-03]]`
    },
    {
      title: 'Northwind Logistics GmbH',
      type: 'organization',
      tags: ['case/demo'],
      attrs: { industry: 'Freight forwarding (fictional)', registration: 'HRB 000000 (demo)', country: 'United States / Germany (demo)', website: 'https://northwind-logistics.example' },
      body: `Fictional front company in [[Case Demo — Brief]].

- Registered at [[Harbor House, 42 Example Street]]
- Operates [[Harbor Warehouse, Pier 9]]
- Employs [[Jonas Keller]] and [[Mara Voss]]
- Domain: [[northwind-logistics.example]]`
    },
    {
      title: 'Harbor House, 42 Example Street',
      type: 'address',
      tags: ['case/demo'],
      attrs: { street: '42 Example Street', city: 'Springfield', region: 'Illinois (demo)', postal: '62701', country: 'United States (demo)' },
      lat: 39.7817,
      lng: -89.6501,
      body: `Registered address of [[Northwind Logistics GmbH]]. Mail drop? (demo)

- Lease signed by [[Jonas Keller]] according to the demo registry extract.`
    },
    {
      title: 'Harbor Warehouse, Pier 9',
      type: 'location',
      tags: ['case/demo'],
      attrs: { category: 'Warehouse', city: 'Hamburg (demo)', country: 'Germany (demo)' },
      lat: 53.5413,
      lng: 9.984,
      body: `Storage site linked to [[Shipment 2026-11-03]]. [[Mara Voss]] was seen here in October 2026 (demo).`
    },
    {
      title: 'northwind-logistics.example',
      type: 'domain',
      tags: ['case/demo'],
      attrs: { registrar: 'Example Registrar (demo)', created: '2026-02-14', nameservers: 'ns1.example.net, ns2.example.net', ip: '203.0.113.42' },
      body: `Domain used by [[Northwind Logistics GmbH]]. Resolves to [[203.0.113.42]].

- MX used by [[j.keller@northwind-mail.example]]
- Certificate transparency shows two additional demo subdomains.`
    },
    {
      title: '203.0.113.42',
      type: 'ip',
      tags: ['case/demo'],
      attrs: { asn: 'AS64500 (documentation)', org: 'Example Hosting (demo)', country: 'Germany (demo)', reverseDns: 'srv-42.northwind-logistics.example' },
      body: `Hosts [[northwind-logistics.example]] (demo).

- Shares a TLS certificate with two other demo domains.`
    },
    {
      title: 'Shipment 2026-11-03',
      type: 'event',
      tags: ['case/demo'],
      attrs: { date: '2026-11-03', status: 'In transit (demo)', participants: 'Jonas Keller, Mara Voss' },
      body: `Shipment arranged by [[Jonas Keller]] and [[Mara Voss]], stored at [[Harbor Warehouse, Pier 9]] before departure.

- Invoice references [[Northwind Logistics GmbH]].`
    }
  ];
})();

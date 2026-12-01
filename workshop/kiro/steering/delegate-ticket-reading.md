---
inclusion: always
---

# Reading the ticket

Don't call the jira, confluence, sentry or testrail tools yourself. Delegate the reading to the
`ticket-reader` sub-agent: it fetches the ticket and its linked resources on a cheaper model and
returns a short brief. Work from that brief and the code.

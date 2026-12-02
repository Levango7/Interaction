# Default agent workspace

This directory is the default root for `workspace_list`, `workspace_read` and
`workspace_write` when `AGENT_WORKSPACE` is not set.

Point `AGENT_WORKSPACE` at a real project to let the agent inspect it. Keep the default
directory free of secrets: the kernel is local, but it is still an agent with file access.

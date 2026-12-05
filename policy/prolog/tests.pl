% Unit tests for policy.pl on the demo facts.  swipl -g run_tests -t halt prolog/tests.pl

:- use_module(library(plunit)).
:- use_module(policy).
:- prolog_load_context(directory, Dir), atom_concat(Dir, '/facts/demo.pl', F), facts:consult(F).

v(Member, Op, Path, V, R) :-
    split_string(Path, "/", "", Parts),
    maplist([P, A]>>atom_string(A, P), Parts, Segs),
    decide(req('demo-org', 'demo-repo', Member, Op, Segs), V, R).

:- begin_tests(policy).

test(allowed)               :- v(alice, modify, "frontend/app.ts", allow, 'scope.write').
test(allowed_deep)          :- v(alice, create, "frontend/src/ui/button.tsx", allow, _).
test(admin_everywhere)      :- v(admin, delete, "backend/api.ts", allow, _).
test(out_of_scope)          :- v(alice, modify, "backend/api.ts", deny, 'scope.write').
test(prefix_is_not_scope)   :- v(alice, create, "frontend-malicious/x.ts", deny, 'scope.write').
test(scope_folder_itself)   :- v(alice, delete, "frontend", deny, 'scope.write').
test(nested_scope)          :- v(admin, modify, "docs/public/a.md", allow, _).
test(unknown_member)        :- v(mallory, modify, "frontend/app.ts", deny, 'member.unknown').
test(revoked_member)        :- v(carol, modify, "docs/public/a.md", deny, 'member.revoked').
test(protected_file)        :- v(alice, modify, "frontend/package.json", review, 'path.protected').
test(protected_dir)         :- v(bob, create, "backend/.claude/settings.json", review, 'path.protected').
test(protected_for_admin)   :- v(admin, modify, "makefile", review, 'path.protected').
test(dotdot)                :- v(alice, modify, "frontend/../backend/api.ts", deny, 'path.invalid').
test(dot)                   :- v(alice, modify, "frontend/./app.ts", deny, 'path.invalid').
test(absolute)              :- v(admin, modify, "/etc/passwd", deny, 'path.invalid').
test(empty_segment)         :- v(alice, modify, "frontend//app.ts", deny, 'path.invalid').
test(backslash)             :- v(alice, modify, "frontend\\..\\backend", deny, 'path.invalid').
test(git_dir)               :- v(admin, modify, ".git/config", deny, 'path.hard_deny').
test(git_nested)            :- v(alice, create, "frontend/.git/hooks/pre-commit", deny, 'path.hard_deny').
test(bad_operation)         :- v(alice, chmod, "frontend/app.ts", deny, 'operation.invalid').
test(other_workspace)       :- decide(req('demo-org', 'other-repo', alice, modify, [frontend, 'a.ts']), deny, 'workspace.unknown').
test(other_org)             :- decide(req('evil-org', 'demo-repo', alice, modify, [frontend, 'a.ts']), deny, 'workspace.unknown').
test(malformed_request)     :- decide(not_a_request, deny, 'policy.default_deny').
test(unbound_request)       :- decide(_, deny, _).
% letter case is handled by the host (path_key is lower case): an upper-case key matches no fact
test(case_is_host_job)      :- v(alice, modify, "FRONTEND/app.ts", deny, 'scope.write').

:- end_tests(policy).

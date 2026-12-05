% INVARIANT write policy. Draft proposed by Nolann, to be validated by Bhavik.
%
% decide(+Request, -Verdict, -RuleId)
%   Request = req(Org, Workspace, Member, Operation, Segments), all atoms; Segments is path_key split on "/".
%   Verdict is allow, review or deny. Anything unexpected, including an error, is deny.
%
% Trusted facts live in module `facts`, loaded from a host-controlled file (see facts/demo.pl). Nothing a
% client sends can add or change a fact: requests arrive as JSON data and are only compared with facts.

:- module(policy, [decide/3, scope_list/1]).
:- use_module(library(lists)).
:- use_module(library(apply)).

:- dynamic facts:workspace/2, facts:member/4, facts:scope/4, facts:revoked/3,
           facts:protected_file/1, facts:protected_dir/1, facts:hard_deny_dir/1.

decide(Req, Verdict, Rule) :-
    (   catch(verdict(Req, V, R), _, fail)
    ->  Verdict = V, Rule = R
    ;   Verdict = deny, Rule = 'policy.default_deny'
    ).

% First matching clause wins. The last one is the only way to get allow.
verdict(req(Org, Ws, _, _, _), deny, 'workspace.unknown') :- \+ facts:workspace(Org, Ws), !.
verdict(req(Org, Ws, M, _, _), deny, 'member.unknown')    :- \+ facts:member(Org, Ws, M, _), !.
verdict(req(Org, Ws, M, _, _), deny, 'member.revoked')    :- facts:revoked(Org, Ws, M), !.
verdict(req(_, _, _, Op, _), deny, 'operation.invalid')   :- \+ memberchk(Op, [create, modify, delete]), !.
verdict(req(Org, Ws, M, Op, _), deny, 'operation.denied') :-
    \+ ( facts:member(Org, Ws, M, Role), role_allows(Role, Op) ), !.
verdict(req(_, _, _, _, Segs), deny, 'path.invalid')      :- \+ plain_path(Segs), !.
verdict(req(_, _, _, _, Segs), deny, 'path.hard_deny')    :- member(S, Segs), hard_deny(S), !.
verdict(req(Org, Ws, M, _, Segs), deny, 'scope.write')    :- \+ in_scope(Org, Ws, M, Segs), !.
verdict(req(_, _, _, _, Segs), review, 'path.protected')  :- protected(Segs), !.
verdict(req(_, _, _, _, _), allow, 'scope.write').

role_allows(admin, _).
role_allows(writer, Op) :- memberchk(Op, [create, modify, delete]).

% No empty, "." or ".." segment (so no absolute path), no backslash, no NUL.
plain_path(Segs) :-
    Segs = [_|_],
    forall(member(S, Segs),
           ( atom(S), S \== '', S \== '.', S \== '..',
             \+ sub_atom(S, _, _, _, '\\'), \+ sub_atom(S, _, _, _, '\0') )).

hard_deny('.git').
hard_deny('.synchack').
hard_deny(S) :- facts:hard_deny_dir(S).

% Whole path components: scope frontend matches frontend/x, never frontend-malicious/x nor frontend itself.
in_scope(Org, Ws, M, Segs) :-
    facts:scope(Org, Ws, M, Scope),
    (   Scope == '*'
    ->  true
    ;   atomic_list_concat(ScopeSegs, '/', Scope),
        append(ScopeSegs, [_|_], Segs)
    ), !.

protected(Segs) :- last(Segs, Name), facts:protected_file(Name), !.
protected(Segs) :- append(Dirs, [_], Segs), member(D, Dirs), facts:protected_dir(D), !.

% Member -> scopes, for GET /v1/scopes (display only).
scope_list(Pairs) :-
    findall(M-S, facts:scope(_, _, M, S), Pairs).

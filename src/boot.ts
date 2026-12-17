// The home page. Old table links still work: ?fixture=<name> and ?encounter
// open the same fixture on the play table, where the Salt Vault and the rules
// zoo now run on the play engine.
const params = new URLSearchParams(location.search);
const fixture = params.get('fixture') ?? (params.has('encounter') ? 'salt-vault' : null);
if (fixture) location.replace(`./play.html?fixture=${encodeURIComponent(fixture)}`);

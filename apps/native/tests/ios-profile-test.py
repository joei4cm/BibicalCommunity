from datetime import datetime, timedelta
from pathlib import Path
import hashlib
import runpy
import uuid

module = runpy.run_path("scripts/ios-profile.py")
prepare = module["prepare"]
check_identity = module["check_identity"]
project = Path("ios/App/App.xcodeproj/project.pbxproj").read_text()
ent = {"application-identifier": "ABCDE12345.app.logoshome.shell", "aps-environment": "production"}
profile = {"TeamIdentifier": ["ABCDE12345"], "UUID": str(uuid.uuid4()), "Entitlements": ent,
           "ExpirationDate": datetime.now() + timedelta(days=1)}
patched, options = prepare(profile, project)
assert patched.count('CODE_SIGN_IDENTITY = "Apple Distribution";') == 2
assert options["method"] == "app-store-connect"
assert options["provisioningProfiles"]["app.logoshome.shell"] == profile["UUID"].upper()
for invalid in [
    {"Entitlements": {**ent, "aps-environment": "development"}},
    {"Entitlements": {**ent, "application-identifier": "ABCDE12345.other"}},
    {"Entitlements": {**ent, "get-task-allow": True}},
    {"ProvisionedDevices": ["local"]},
    {"ExpirationDate": datetime(2001, 1, 1)},
]:
    try:
        prepare({**profile, **invalid}, project)
    except ValueError:
        continue
    raise AssertionError("Expected rejection of invalid profile")
cert = b"distribution fixture"
fingerprint = hashlib.sha1(cert).hexdigest().upper()
identities = f'  1) {fingerprint} "Apple Distribution: Fixture"\n     1 valid identities found'
check_identity({"DeveloperCertificates": [b"previous", cert]}, identities)
prepare(profile, project, "ABCDE12345")
for reject in [
    lambda: check_identity({"DeveloperCertificates": [b"other"]}, identities),
    lambda: check_identity({"DeveloperCertificates": [cert]}, "0 valid identities found"),
    lambda: prepare(profile, project, "ABCDE12346"),
]:
    try:
        reject()
    except ValueError:
        continue
    raise AssertionError("Expected signing identity or team mismatch")
print("App Store profile validation passed")

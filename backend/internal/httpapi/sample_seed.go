package httpapi

import "github.com/praveenmenon/Owlpost/backend/internal/sampleseed"

// Re-exported so other httpapi files/tests can keep referring to these by
// their pre-refactor package-local names; the canonical definitions (and all
// sample-seed SQL) now live in internal/sampleseed. demoProtoFilename is kept
// here because deleteCollectionProtobuf (collectionshandler.go) still needs
// to recognize the demo proto to block its deletion from a sample collection.
const (
	sampleCollectionName           = sampleseed.SampleCollectionName
	sampleSeedPreferenceKey        = sampleseed.SampleSeedPreferenceKey
	sampleSeedVersionPreferenceKey = sampleseed.SampleSeedVersionPreferenceKey
	demoProtoFilename              = sampleseed.DemoProtoFilename
)

var demoProtoContent = sampleseed.DemoProtoContent

func demoProtoIsKnownStaleStock(content string) bool {
	return sampleseed.DemoProtoIsKnownStaleStock(content)
}

func demoProtoIsReplaceableStock(content string) bool {
	return sampleseed.DemoProtoIsReplaceableStock(content)
}

func sampleRequests() []sampleseed.RequestSpec {
	return sampleseed.SampleRequests()
}

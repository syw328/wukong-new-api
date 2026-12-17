package channel

import (
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/relay/common"
	relayconstant "github.com/QuantumNous/new-api/relay/constant"
	"github.com/QuantumNous/new-api/relay/helper"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestPlatformChatPrechargeTokens(t *testing.T) {
	original := loadPlatformRelayConfig()
	t.Cleanup(func() { platformRelayCfg = original })
	platformRelayCfg = &platformRelayConfig{channelIds: map[int]struct{}{7: {}}}
	info := &common.RelayInfo{TokenUnlimited: true, RelayMode: relayconstant.RelayModeChatCompletions}
	for _, format := range []types.RelayFormat{types.RelayFormatOpenAI, types.RelayFormatOpenAIResponses, types.RelayFormatClaude} {
		info.RelayFormat = format
		assert.Equal(t, 1024, PlatformChatPrechargeTokens(info, 7, 200000))
		assert.Equal(t, 0, PlatformChatPrechargeTokens(info, 7, 0))
		assert.Equal(t, 512, PlatformChatPrechargeTokens(info, 7, 512))
		assert.Equal(t, 200000, PlatformChatPrechargeTokens(info, 8, 200000))
		info.TokenUnlimited = false
		assert.Equal(t, 200000, PlatformChatPrechargeTokens(info, 7, 200000))
		info.TokenUnlimited = true
	}
	info.RelayFormat = types.RelayFormatOpenAIImage
	assert.Equal(t, 200000, PlatformChatPrechargeTokens(info, 7, 200000))
	saved := ratio_setting.ModelRatio2JSONString()
	t.Cleanup(func() { require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(saved)) })
	require.NoError(t, ratio_setting.UpdateModelRatioByJSONString(`{"platform-chat-test":1}`))
	ctx, _ := gin.CreateTestContext(httptest.NewRecorder())
	info.OriginModelName, info.UsingGroup = "platform-chat-test", "default"
	info.RelayFormat = types.RelayFormatOpenAI
	for _, requested := range []int{0, 200000} {
		meta := &types.TokenCountMeta{MaxTokens: PlatformChatPrechargeTokens(info, 7, requested)}
		price, err := helper.ModelPriceHelper(ctx, info, 2000, meta)
		require.NoError(t, err)
		assert.Equal(t, 2000+min(requested, 1024), price.QuotaToPreConsume)
	}
	platformRelayCfg = nil
	assert.Equal(t, 200000, PlatformChatPrechargeTokens(info, 7, 200000))
}
